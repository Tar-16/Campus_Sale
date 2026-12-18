import type { Db } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { notFound } from '../lib/httpError.js';
import type { StorageProvider } from '../storage/provider.js';
import { type Actor, allowedEvents } from './stateMachine.js';

// The order as the API returns it, shared by every route that answers with an
// order (orders, payments, handover, disputes) so the web app sees one shape.

export const orderInclude = {
  buyer: { select: { id: true, name: true } },
  seller: { select: { id: true, name: true } },
  listing: {
    select: {
      id: true,
      title: true,
      location: true,
      category: { select: { slug: true } },
      images: { select: { storageKey: true }, orderBy: { position: 'asc' }, take: 1 },
    },
  },
} as const satisfies Prisma.OrderInclude;

export type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function serializeOrder(order: OrderWithRelations, actor: Actor, storage: StorageProvider) {
  const viewerId = actor.type === 'user' ? actor.userId : null;
  const cover = order.listing.images[0];
  return {
    id: order.id,
    status: order.status,
    paymentMode: order.paymentMode,
    amountPaise: order.amountPaise,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    expiresAt: order.expiresAt?.toISOString() ?? null,
    disputeDeadlineAt: order.disputeDeadlineAt?.toISOString() ?? null,
    buyerConfirmedAt: order.buyerConfirmedAt?.toISOString() ?? null,
    sellerConfirmedAt: order.sellerConfirmedAt?.toISOString() ?? null,
    listing: {
      id: order.listing.id,
      title: order.listing.title,
      location: order.listing.location,
      categorySlug: order.listing.category.slug,
      coverImageUrl: cover ? storage.publicUrl(cover.storageKey) : null,
    },
    buyer: order.buyer,
    seller: order.seller,
    viewerRole:
      viewerId === order.buyerId ? 'buyer' : viewerId === order.sellerId ? 'seller' : 'admin',
    allowedEvents: allowedEvents(order, actor),
  };
}

/** The order, if the caller is a party to it or an admin; otherwise 404. */
export async function loadVisibleOrder(db: Db, id: string, actor: Actor) {
  const order = await db.order.findUnique({ where: { id }, include: orderInclude });
  const visible =
    order &&
    actor.type === 'user' &&
    (actor.isAdmin || actor.userId === order.buyerId || actor.userId === order.sellerId);
  // 404, not 403: unlike listings, an order is private to its two parties.
  if (!visible) throw notFound('order_not_found');
  return order;
}
