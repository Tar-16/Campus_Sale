import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/httpError.js';
import type { RateLimitStore } from '../lib/rateLimit.js';
import { notifyNewMessage, publish } from '../notifications/service.js';
import { realtime } from '../realtime/bus.js';
import type { StorageProvider } from '../storage/provider.js';
import {
  type ConversationWithRelations,
  type PublicMessage,
  conversationInclude,
  serializeConversation,
  serializeMessage,
} from './serialize.js';

// Chat, shared by the REST routes and the Socket.IO server so both enforce the
// same rules: only the conversation's buyer and seller may read or write it,
// messages are validated and length-limited, and each user's sends are
// rate-limited.

const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

/**
 * Trimmed, with Windows line endings folded and control characters other than
 * newline and tab removed (Postgres text cannot hold NUL, and the rest only
 * ever render as garbage).
 */
export function normaliseMessageBody(raw: unknown, maxLength: number): string {
  if (typeof raw !== 'string') throw badRequest('message_invalid');
  const body = raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  if (body.length === 0) throw badRequest('message_empty');
  if (body.length > maxLength) throw badRequest('message_too_long', { maxLength });
  return body;
}

interface Cursor {
  t: string;
  id: string;
}

const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');

function decodeCursor(raw: string): Cursor {
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<Cursor>;
    if (typeof c.t !== 'string' || typeof c.id !== 'string' || Number.isNaN(Date.parse(c.t))) {
      throw new Error('bad cursor');
    }
    return { t: c.t, id: c.id };
  } catch {
    throw badRequest('invalid_cursor');
  }
}

export class ChatService {
  constructor(
    private readonly deps: {
      db: Db;
      config: Config;
      rateLimitStore: RateLimitStore;
      storage: StorageProvider;
    },
  ) {}

  private get db() {
    return this.deps.db;
  }

  private serialize(c: ConversationWithRelations, viewerId: string) {
    return serializeConversation(c, viewerId, this.deps.storage);
  }

  /**
   * The conversation, if `userId` is one of its two participants. Anyone else
   * gets the same 404 as for a conversation that does not exist, so ids cannot
   * be probed. Admins are not participants: chat is private to the two sides.
   */
  async loadForParticipant(conversationId: string, userId: string) {
    const c = await this.db.conversation.findUnique({
      where: { id: conversationId },
      include: conversationInclude,
    });
    if (!c || (c.buyerId !== userId && c.sellerId !== userId)) {
      throw notFound('conversation_not_found');
    }
    return c;
  }

  async get(conversationId: string, userId: string) {
    return this.serialize(await this.loadForParticipant(conversationId, userId), userId);
  }

  /** The viewer's conversations, most recently active first. */
  async listForUser(userId: string) {
    const rows = await this.db.conversation.findMany({
      where: { OR: [{ buyerId: userId }, { sellerId: userId }] },
      include: conversationInclude,
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 100,
    });
    return rows.map((c) => this.serialize(c, userId));
  }

  /** The order's conversation, created on first open. Parties only. */
  async openForOrder(orderId: string, userId: string) {
    const order = await this.db.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.sellerId !== userId)) {
      throw notFound('order_not_found');
    }
    const find = () =>
      this.db.conversation.findUnique({ where: { orderId }, include: conversationInclude });
    let c = await find();
    if (!c) {
      try {
        c = await this.db.conversation.create({
          data: {
            kind: 'ORDER',
            orderId,
            listingId: order.listingId,
            buyerId: order.buyerId,
            sellerId: order.sellerId,
          },
          include: conversationInclude,
        });
      } catch (e) {
        // Both parties opened it at once: the order_id unique key picked one.
        if (!isUniqueViolation(e)) throw e;
        c = await find();
      }
    }
    return this.serialize(c!, userId);
  }

  /**
   * "Message seller": the buyer's conversation about a listing before buying.
   * One per buyer per listing; asking again returns the existing one, whatever
   * has happened to the listing since. Starting a new one needs a listing that
   * is still for sale (or reserved), visible, and whose seller is not banned.
   */
  async openForListing(listingId: string, buyerId: string) {
    const listing = await this.db.listing.findUnique({
      where: { id: listingId },
      include: { seller: { select: { bannedAt: true } } },
    });
    if (!listing) throw notFound('listing_not_found');
    if (listing.sellerId === buyerId) throw forbidden('cannot_message_own_listing');

    const find = () =>
      this.db.conversation.findFirst({
        where: { kind: 'LISTING', listingId, buyerId },
        include: conversationInclude,
      });
    let c = await find();
    if (!c) {
      if (listing.hiddenAt) throw notFound('listing_not_found');
      if (
        listing.seller.bannedAt ||
        (listing.status !== 'ACTIVE' && listing.status !== 'RESERVED')
      ) {
        throw conflict('listing_unavailable');
      }
      try {
        c = await this.db.conversation.create({
          data: { kind: 'LISTING', listingId, buyerId, sellerId: listing.sellerId },
          include: conversationInclude,
        });
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        c = await find();
      }
    }
    return this.serialize(c!, buyerId);
  }

  /** Newest first, keyset-paged on (created_at, id). */
  async history(
    conversationId: string,
    userId: string,
    opts: { cursor?: string; limit?: number } = {},
  ): Promise<{ items: PublicMessage[]; nextCursor: string | null }> {
    await this.loadForParticipant(conversationId, userId);
    const limit = Math.min(opts.limit ?? this.deps.config.chat.historyPageSize, 100);
    const cursor = opts.cursor ? decodeCursor(opts.cursor) : null;
    const before = cursor ? new Date(cursor.t) : null;

    const rows = await this.db.message.findMany({
      where: {
        conversationId,
        ...(cursor && before
          ? {
              OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: cursor.id } }],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return {
      items: items.map(serializeMessage),
      nextCursor:
        hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null,
    };
  }

  /** Marks the viewer's message notifications for this conversation as read. */
  async markRead(conversationId: string, userId: string) {
    await this.loadForParticipant(conversationId, userId);
    await this.db.notification.updateMany({
      where: { userId, conversationId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  /**
   * Sends a message. Order of checks: the rate limit first (cheapest, and it
   * counts abusive attempts too), then the body, then membership. After commit
   * the message is broadcast to the conversation's room and the recipient's
   * bell is updated.
   */
  async send(conversationId: string, senderId: string, rawBody: unknown): Promise<PublicMessage> {
    const { config, rateLimitStore } = this.deps;
    try {
      const n = await rateLimitStore.hit(`chat:${senderId}`, config.chat.rateLimitWindowSeconds);
      if (n > config.chat.rateLimitMax) {
        throw new HttpError('rate_limited', 429, {
          retryAfterSeconds: config.chat.rateLimitWindowSeconds,
        });
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
      // Same policy as the auth limiter: a cache outage does not stop chat.
      console.error('chat rate limiter unavailable, failing open:', (e as Error).message);
    }

    const body = normaliseMessageBody(rawBody, config.chat.messageMaxLength);
    const conversation = await this.loadForParticipant(conversationId, senderId);

    const sender = await this.db.user.findUniqueOrThrow({
      where: { id: senderId },
      select: { name: true, bannedAt: true },
    });
    // The socket is dropped on a ban; this closes the gap for a send in flight.
    if (sender.bannedAt) throw forbidden('account_banned');

    const message = await this.db.$transaction(async (tx) => {
      const m = await tx.message.create({ data: { conversationId, senderId, body } });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: m.createdAt },
      });
      return m;
    });

    const dto = serializeMessage(message);
    realtime.emit('message', dto);

    const recipientId =
      conversation.buyerId === senderId ? conversation.sellerId : conversation.buyerId;
    try {
      publish([
        await notifyNewMessage(this.db, {
          recipientId,
          conversationId,
          senderName: sender.name,
          preview: body,
        }),
      ]);
    } catch (e) {
      // The message is stored and delivered; a missed bell is not worth a 500.
      console.error('message notification failed:', (e as Error).message);
    }
    return dto;
  }
}
