import type { Db } from '../db.js';
import type { Notification, Order, Prisma } from '../generated/prisma/client.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import { realtime } from '../realtime/bus.js';
import { serializeNotification } from './serialize.js';

// Who hears about what. Notifications are written inside the transaction of
// the event they describe, so a committed order change always has its
// notifications and a rolled-back one never does; `publish` pushes them over
// the socket once the caller's transaction has committed.

type Tx = Prisma.TransactionClient;
type Party = 'buyer' | 'seller';

const quote = (title: string) => `“${title.length > 60 ? `${title.slice(0, 57)}…` : title}”`;

/** What each party is told when an order reaches `to`. Null: nothing to say. */
function statusText(to: OrderStatus, party: Party, item: string, from: OrderStatus | null) {
  switch (to) {
    case 'pending_payment':
      return party === 'seller' ? `New order for ${item}, waiting for the buyer's payment.` : null;
    case 'reserved':
      return party === 'seller' ? `${item} was reserved for a cash meetup.` : null;
    case 'paid_held':
      return party === 'buyer'
        ? `Your payment for ${item} is held until the handover.`
        : `${item} has been paid for. Arrange the handover with the buyer.`;
    case 'completed':
      if (from === 'disputed') {
        return party === 'buyer'
          ? `Dispute on ${item} decided: the payment was released to the seller.`
          : `Dispute on ${item} decided in your favour: the payment was released to you.`;
      }
      return `Order for ${item} is complete.`;
    case 'refunded':
      if (from === 'disputed') {
        return party === 'buyer'
          ? `Dispute on ${item} decided in your favour: you were refunded.`
          : `Dispute on ${item} decided: the buyer was refunded.`;
      }
      return party === 'buyer'
        ? `Your payment for ${item} was refunded.`
        : `Order for ${item} was cancelled and the buyer refunded.`;
    case 'expired':
      return `Order for ${item} expired before payment.`;
    case 'cancelled':
      return `Order for ${item} was cancelled.`;
    case 'no_show':
      return `Cash order for ${item} was marked as a no-show.`;
    case 'disputed':
      return party === 'seller'
        ? `The buyer raised a dispute on ${item}. An admin will decide.`
        : `Your dispute on ${item} was opened. An admin will decide.`;
  }
}

export interface OrderChange {
  order: Pick<Order, 'id' | 'buyerId' | 'sellerId' | 'listingId'>;
  from: OrderStatus | null;
  to: OrderStatus;
  event: string;
  /** The user who caused it; they are not notified of their own action. */
  actorUserId: string | null;
}

/**
 * Writes the notifications for one order event, in the caller's transaction.
 *
 * Every party except the actor hears about a status change. A one-sided
 * confirmation (the status does not move) tells the other side it is their
 * turn. A new dispute also goes to every admin.
 */
export async function notifyOrderChange(tx: Tx, change: OrderChange): Promise<Notification[]> {
  const { order, from, to, event, actorUserId } = change;
  const listing = await tx.listing.findUniqueOrThrow({
    where: { id: order.listingId },
    select: { title: true },
  });
  const item = quote(listing.title);
  const link = `/orders/${order.id}`;
  const disputeRelated = to === 'disputed' || from === 'disputed';
  const type = disputeRelated ? 'DISPUTE' : 'ORDER_STATUS';

  const rows: Prisma.NotificationCreateManyInput[] = [];
  const parties: [Party, string][] = [
    ['buyer', order.buyerId],
    ['seller', order.sellerId],
  ];

  for (const [party, userId] of parties) {
    if (userId === actorUserId) continue;
    let body: string | null;
    if (from === to) {
      // Recorded but not moved: one side confirmed a cash meetup.
      body =
        event === 'confirm_meetup'
          ? `The ${party === 'buyer' ? 'seller' : 'buyer'} confirmed the meetup for ${item}. Confirm it too to complete the order.`
          : null;
    } else {
      body = statusText(to, party, item, from);
    }
    if (body) rows.push({ userId, type, body, link, orderId: order.id });
  }

  if (to === 'disputed' && from !== 'disputed') {
    const admins = await tx.user.findMany({
      where: { role: 'ADMIN', bannedAt: null },
      select: { id: true },
    });
    for (const a of admins) {
      if (a.id === order.buyerId || a.id === order.sellerId) continue;
      rows.push({
        userId: a.id,
        type: 'DISPUTE',
        body: `New dispute on ${item}.`,
        link: '/admin/disputes',
        orderId: order.id,
      });
    }
  }

  if (rows.length === 0) return [];
  return tx.notification.createManyAndReturn({ data: rows });
}

/** P2002 on the one-unread-per-conversation index: another send got there first. */
const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

/**
 * A new message for `recipientId`. Collapses into the recipient's existing
 * unread notification for the conversation, so ten messages ring the bell
 * once; the row is refreshed to show the latest message and moves to the top.
 */
export async function notifyNewMessage(
  db: Db,
  input: { recipientId: string; conversationId: string; senderName: string; preview: string },
): Promise<Notification> {
  const body = `${input.senderName}: ${input.preview.length > 80 ? `${input.preview.slice(0, 77)}…` : input.preview}`;
  const link = `/messages/${input.conversationId}`;
  const where = {
    userId: input.recipientId,
    conversationId: input.conversationId,
    type: 'NEW_MESSAGE' as const,
    readAt: null,
  };

  // Two attempts: an update that finds nothing and a create that loses the race
  // to a concurrent send means the row now exists, and the retry updates it.
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await db.notification.findFirst({ where });
    if (existing) {
      return db.notification.update({
        where: { id: existing.id },
        data: { body, createdAt: new Date() },
      });
    }
    try {
      return await db.notification.create({
        data: {
          userId: input.recipientId,
          type: 'NEW_MESSAGE',
          body,
          link,
          conversationId: input.conversationId,
        },
      });
    } catch (e) {
      if (!isUniqueViolation(e) || attempt > 0) throw e;
    }
  }
  throw new Error('unreachable');
}

/** Pushes committed notifications to their users' sockets. Never throws. */
export function publish(rows: readonly Notification[]): void {
  for (const n of rows) {
    try {
      realtime.emit('notification', n.userId, serializeNotification(n));
    } catch (e) {
      console.error('notification publish failed:', (e as Error).message);
    }
  }
}
