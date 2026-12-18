import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/httpError.js';
import type { Order } from '../generated/prisma/client.js';
import type { PaymentMode } from '../generated/prisma/enums.js';
import { notifyOrderChange, publish } from '../notifications/service.js';
import type { TransitionContext } from './stateMachine.js';

/** The partial unique index from 20260102000000_invariants. */
const ONE_ACTIVE_ORDER_INDEX = 'orders_one_active_order_per_listing';

/**
 * True when an INSERT lost to the one-active-order-per-listing index. Prisma
 * reports a unique violation as P2002; the driver's original message names the
 * index, which keeps any future unique key on orders from being mistaken for it.
 */
function isActiveOrderConflict(e: unknown): boolean {
  if ((e as { code?: string } | null)?.code !== 'P2002') return false;
  return JSON.stringify((e as { meta?: unknown }).meta ?? {}).includes(ONE_ACTIVE_ORDER_INDEX);
}

export interface CreateOrderInput {
  listingId: string;
  buyerId: string;
  paymentMode: PaymentMode;
  /** Cash only: the buyer ticked the "platform does not mediate cash" box. */
  acceptCashDisclaimer?: boolean;
}

/**
 * Creates an order and reserves its listing, in one transaction.
 *
 * Two buyers racing for the same listing both pass the status check below; the
 * database's partial unique index then lets exactly one INSERT commit and fails
 * the other, which becomes a clean 409. No application lock is involved, so the
 * guarantee holds across API processes too.
 */
export async function createOrder(ctx: TransitionContext, input: CreateOrderInput): Promise<Order> {
  const now = (ctx.now ?? (() => new Date()))();
  const { orders } = ctx.config;

  try {
    const { order, notifications } = await ctx.db.$transaction(async (tx) => {
      const listing = await tx.listing.findUnique({
        where: { id: input.listingId },
        include: { seller: { select: { bannedAt: true } } },
      });
      if (!listing) throw notFound('listing_not_found');
      if (listing.sellerId === input.buyerId) throw forbidden('cannot_buy_own_listing');
      // Hidden by a moderator, or sold by a banned user: not for sale, and
      // indistinguishable to the buyer from any other unavailable listing.
      if (listing.hiddenAt || listing.seller.bannedAt) throw conflict('listing_unavailable');
      if (listing.status !== 'ACTIVE') {
        throw conflict('listing_unavailable', { status: listing.status });
      }

      const cash = input.paymentMode === 'CASH';
      if (cash && (!listing.cashEnabled || !listing.cashDisclaimerAcceptedAt)) {
        throw badRequest('cash_not_enabled');
      }
      if (cash && input.acceptCashDisclaimer !== true) {
        throw badRequest('cash_disclaimer_required');
      }

      const order = await tx.order.create({
        data: {
          listingId: listing.id,
          buyerId: input.buyerId,
          sellerId: listing.sellerId,
          paymentMode: input.paymentMode,
          status: cash ? 'reserved' : 'pending_payment',
          // Snapshot: a later price edit cannot change what the buyer agreed to.
          amountPaise: listing.pricePaise,
          // The seller accepted the disclaimer when enabling cash on the listing;
          // that acceptance is copied, the buyer's is made now.
          buyerDisclaimerAcceptedAt: cash ? now : null,
          sellerDisclaimerAcceptedAt: cash ? listing.cashDisclaimerAcceptedAt : null,
          expiresAt: new Date(
            now.getTime() +
              (cash
                ? orders.cashReservationHours * 3_600_000
                : orders.paymentTimeoutMinutes * 60_000),
          ),
        },
      });

      // Conditional, so a listing the seller removed after our read above is not
      // resurrected as RESERVED.
      const reserved = await tx.listing.updateMany({
        where: { id: listing.id, status: 'ACTIVE' },
        data: { status: 'RESERVED' },
      });
      if (reserved.count === 0) throw conflict('listing_unavailable');

      await tx.auditLog.create({
        data: {
          orderId: order.id,
          event: 'create',
          fromStatus: null,
          toStatus: order.status,
          actorType: 'buyer',
          actorId: input.buyerId,
          metadata: { paymentMode: order.paymentMode, amountPaise: order.amountPaise },
        },
      });
      const notifications = await notifyOrderChange(tx, {
        order,
        from: null,
        to: order.status,
        event: 'create',
        actorUserId: input.buyerId,
      });
      return { order, notifications };
    });
    publish(notifications);
    return order;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (isActiveOrderConflict(e)) throw conflict('listing_unavailable');
    throw e;
  }
}
