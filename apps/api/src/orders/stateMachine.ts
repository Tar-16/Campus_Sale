import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { Order, Prisma } from '../generated/prisma/client.js';
import type {
  AuditActor,
  ListingStatus,
  OrderStatus,
  PaymentMode,
} from '../generated/prisma/enums.js';
import { HttpError } from '../lib/httpError.js';
import { notifyOrderChange, publish } from '../notifications/service.js';
import { applyEscrowEffects } from '../payments/escrowEffects.js';

// The order state machine from docs/order-state-machine.md, as data.
//
// `orderTransition` is the ONLY code that changes an order's status. Every
// status write goes through the TRANSITIONS table below: a (payment mode, from
// status, event) triple that is not in the table is illegal and rejected,
// whoever asks. Creating an order is not a transition (there is no "from"); it
// lives in service.ts and writes the same audit log.

export const ORDER_EVENTS = [
  // Escrow
  'payment_captured',
  'payment_timeout',
  'confirm_handover',
  'raise_dispute',
  'auto_release',
  'admin_refund',
  'admin_release',
  // Cash
  'confirm_meetup',
  'no_show',
  // Both
  'cancel',
] as const;
export type OrderEvent = (typeof ORDER_EVENTS)[number];

/** Who is asking. Party roles (buyer/seller) are worked out from the order itself. */
export type Actor = { type: 'system' } | { type: 'user'; userId: string; isAdmin: boolean };
export const SYSTEM_ACTOR: Actor = { type: 'system' };

/** Statuses that hold a listing; mirrors the partial unique index. */
export const ACTIVE_ORDER_STATUSES = [
  'pending_payment',
  'paid_held',
  'disputed',
  'reserved',
] as const satisfies readonly OrderStatus[];

export interface TransitionContext {
  db: Db;
  config: Config;
  /** Injected by tests; defaults to the wall clock. */
  now?: () => Date;
}

interface Transition {
  mode: PaymentMode;
  from: OrderStatus;
  event: OrderEvent;
  to: OrderStatus;
  /** Who may trigger it. Checked against the roles the actor has on THIS order. */
  actors: readonly AuditActor[];
  /**
   * Two-sided confirmation: each side records its own confirmation, and the
   * status only moves to `to` once both have. Until then the event is logged
   * but the order stays where it is.
   */
  bothConfirm?: true;
  /** Returns an error code when a time-based or state precondition fails. */
  guard?: (order: Order, now: Date) => string | null;
  /** Extra columns written with the status change. */
  apply?: (order: Order, now: Date, config: Config) => Prisma.OrderUpdateInput;
  /**
   * Proof the event needs beyond "the right actor asked", supplied by server
   * code through TransitionOptions and never by an HTTP body:
   *  - payment: the payment being captured (payments/service.ts);
   *  - handover_code: the buyer's code matched (escrow/handover.ts). Without it
   *    a seller could complete an order through POST /orders/:id/events.
   */
  requires?: 'payment' | 'handover_code';
}

export interface TransitionOptions {
  /** For payment_captured: the payment row being applied. */
  paymentId?: string;
  /** For confirm_handover: set by escrow/handover.ts once the code matched. */
  handoverCodeVerified?: boolean;
  /** Stored on the audit row, e.g. a dispute reason or an admin's note. */
  metadata?: Record<string, string>;
}

const isDue = (deadline: Date | null, now: Date) => deadline !== null && deadline <= now;

export const TRANSITIONS: readonly Transition[] = [
  // --- Escrow path -----------------------------------------------------------
  {
    mode: 'ESCROW',
    from: 'pending_payment',
    event: 'payment_captured',
    to: 'paid_held',
    actors: ['system'],
    requires: 'payment',
    // The dispute window starts when the money is held.
    apply: (_o, now, config) => ({
      disputeDeadlineAt: new Date(now.getTime() + config.orders.disputeWindowDays * 86_400_000),
    }),
  },
  {
    mode: 'ESCROW',
    from: 'pending_payment',
    event: 'payment_timeout',
    to: 'expired',
    actors: ['system'],
    guard: (o, now) => (isDue(o.expiresAt, now) ? null : 'not_due'),
  },
  { mode: 'ESCROW', from: 'pending_payment', event: 'cancel', to: 'cancelled', actors: ['buyer'] },
  {
    // The buyer confirms by handing over their 6-digit code; the seller confirms
    // by entering it. One event, by the seller, with the code as proof.
    mode: 'ESCROW',
    from: 'paid_held',
    event: 'confirm_handover',
    to: 'completed',
    actors: ['seller'],
    requires: 'handover_code',
    apply: (_o, now) => ({ buyerConfirmedAt: now, sellerConfirmedAt: now }),
  },
  {
    mode: 'ESCROW',
    from: 'paid_held',
    event: 'cancel',
    to: 'refunded',
    actors: ['buyer', 'seller'],
    // "Before meetup": once either side has confirmed the handover, the item has
    // changed hands and the way out is a dispute, not a cancellation.
    guard: (o) => (o.buyerConfirmedAt || o.sellerConfirmedAt ? 'handover_in_progress' : null),
  },
  {
    mode: 'ESCROW',
    from: 'paid_held',
    event: 'raise_dispute',
    to: 'disputed',
    actors: ['buyer'],
    guard: (o, now) =>
      o.disputeDeadlineAt && now < o.disputeDeadlineAt ? null : 'dispute_window_closed',
  },
  {
    mode: 'ESCROW',
    from: 'paid_held',
    event: 'auto_release',
    to: 'completed',
    actors: ['system'],
    guard: (o, now) => (isDue(o.disputeDeadlineAt, now) ? null : 'not_due'),
  },
  { mode: 'ESCROW', from: 'disputed', event: 'admin_refund', to: 'refunded', actors: ['admin'] },
  { mode: 'ESCROW', from: 'disputed', event: 'admin_release', to: 'completed', actors: ['admin'] },

  // --- Cash path -------------------------------------------------------------
  {
    mode: 'CASH',
    from: 'reserved',
    event: 'confirm_meetup',
    to: 'completed',
    actors: ['buyer', 'seller'],
    bothConfirm: true,
  },
  { mode: 'CASH', from: 'reserved', event: 'cancel', to: 'cancelled', actors: ['buyer', 'seller'] },
  {
    mode: 'CASH',
    from: 'reserved',
    event: 'no_show',
    to: 'no_show',
    actors: ['system'],
    guard: (o, now) => (isDue(o.expiresAt, now) ? null : 'not_due'),
  },
];

export function findTransition(
  mode: PaymentMode,
  from: OrderStatus,
  event: OrderEvent,
): Transition | undefined {
  return TRANSITIONS.find((t) => t.mode === mode && t.from === from && t.event === event);
}

/** The roles `actor` has on `order`, most specific first. */
function rolesOf(actor: Actor, order: Pick<Order, 'buyerId' | 'sellerId'>): AuditActor[] {
  if (actor.type === 'system') return ['system'];
  const roles: AuditActor[] = [];
  if (actor.userId === order.buyerId) roles.push('buyer');
  if (actor.userId === order.sellerId) roles.push('seller');
  if (actor.isAdmin) roles.push('admin');
  return roles;
}

/** What happens to the listing when an order reaches `to`; null means nothing. */
function listingStatusFor(to: OrderStatus): ListingStatus | null {
  switch (to) {
    case 'completed':
      return 'SOLD';
    case 'expired':
    case 'cancelled':
    case 'refunded':
    case 'no_show':
      return 'ACTIVE';
    default:
      return null;
  }
}

export class OrderTransitionError extends HttpError {}

const illegal = (order: Order, event: OrderEvent) =>
  new OrderTransitionError('illegal_transition', 409, {
    status: order.status,
    paymentMode: order.paymentMode,
    event,
  });

export interface TransitionResult {
  order: Order;
  from: OrderStatus;
  /** False when the event was recorded but the status did not move (one-sided confirm). */
  statusChanged: boolean;
}

/**
 * Applies `event` to the order, or throws without changing anything.
 *
 * Runs in one database transaction holding the order row lock (SELECT ... FOR
 * UPDATE), so two events racing on the same order are applied one after the
 * other, each against the state the previous one left: the buyer and seller
 * confirming at the same instant still complete the order, and a timeout racing
 * a cancellation applies exactly one of them. The listing update, the audit row
 * and the parties' notifications are written in the same transaction, so they
 * all agree or none happen; the notifications go out over the socket after
 * commit.
 */
export async function orderTransition(
  ctx: TransitionContext,
  orderId: string,
  event: OrderEvent,
  actor: Actor,
  options: TransitionOptions = {},
): Promise<TransitionResult> {
  const now = (ctx.now ?? (() => new Date()))();

  const { result, notifications } = await ctx.db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "orders" WHERE "id" = ${orderId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new OrderTransitionError('order_not_found', 404);
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });

    const transition = findTransition(order.paymentMode, order.status, event);
    if (!transition) throw illegal(order, event);

    const role = rolesOf(actor, order).find((r) => transition.actors.includes(r));
    if (!role) {
      throw new OrderTransitionError('actor_not_allowed', 403, {
        event,
        allowed: transition.actors,
      });
    }

    const blocked = transition.guard?.(order, now);
    if (blocked) throw new OrderTransitionError(blocked, 409, { status: order.status, event });
    if (transition.requires === 'payment' && !options.paymentId) {
      throw new OrderTransitionError('payment_required', 409, { event });
    }
    if (transition.requires === 'handover_code' && !options.handoverCodeVerified) {
      throw new OrderTransitionError('handover_code_required', 409, { event });
    }

    const data: Prisma.OrderUpdateInput = { ...transition.apply?.(order, now, ctx.config) };
    let to = transition.to;
    if (transition.bothConfirm) {
      const mine = role === 'buyer' ? order.buyerConfirmedAt : order.sellerConfirmedAt;
      const theirs = role === 'buyer' ? order.sellerConfirmedAt : order.buyerConfirmedAt;
      if (mine) throw new OrderTransitionError('already_confirmed', 409, { event });
      data[role === 'buyer' ? 'buyerConfirmedAt' : 'sellerConfirmedAt'] = now;
      if (!theirs) to = order.status;
    }
    data.status = to;

    const updated = await tx.order.update({ where: { id: orderId }, data });
    const statusChanged = to !== order.status;

    const listingStatus = statusChanged ? listingStatusFor(to) : null;
    if (listingStatus) {
      // Only a RESERVED listing follows its order: one an admin removed meanwhile
      // stays removed.
      await tx.listing.updateMany({
        where: { id: order.listingId, status: 'RESERVED' },
        data: { status: listingStatus },
      });
    }

    // Money follows the status, in this transaction (payments/escrowEffects.ts).
    const money =
      statusChanged || event === 'payment_captured'
        ? await applyEscrowEffects(tx, {
            order,
            event,
            to,
            now,
            config: ctx.config,
            paymentId: options.paymentId,
          })
        : {};

    const metadata = { ...money, ...options.metadata };
    await tx.auditLog.create({
      data: {
        orderId,
        event,
        fromStatus: order.status,
        toStatus: to,
        actorType: role,
        actorId: actor.type === 'user' ? actor.userId : null,
        ...(Object.keys(metadata).length > 0
          ? { metadata: metadata as Prisma.InputJsonObject }
          : {}),
      },
    });

    // Notifications are part of the event: same transaction, pushed after commit.
    const notifications = await notifyOrderChange(tx, {
      order,
      from: order.status,
      to,
      event,
      actorUserId: actor.type === 'user' ? actor.userId : null,
    });

    return { result: { order: updated, from: order.status, statusChanged }, notifications };
  });

  publish(notifications);
  return result;
}

/**
 * The events `actor` could trigger on `order` right now, by the same table and
 * guards `orderTransition` uses. The frontend shows exactly these as buttons,
 * so the UI can never offer an action the API would refuse.
 */
export function allowedEvents(order: Order, actor: Actor, now = new Date()): OrderEvent[] {
  const roles = rolesOf(actor, order);
  return TRANSITIONS.filter((t) => {
    if (t.mode !== order.paymentMode || t.from !== order.status) return false;
    const role = roles.find((r) => t.actors.includes(r));
    if (!role || t.guard?.(order, now)) return false;
    if (t.bothConfirm) {
      return !(role === 'buyer' ? order.buyerConfirmedAt : order.sellerConfirmedAt);
    }
    return true;
  }).map((t) => t.event);
}
