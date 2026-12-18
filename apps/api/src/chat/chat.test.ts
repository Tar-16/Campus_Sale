import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type TestUser,
  authHeader,
  createListing,
  createTestApp,
  createTestDb,
  signIn,
} from '../test/helpers.js';

// Chat over REST, and the notifications it and order changes produce. The
// socket transport has its own file (socket.test.ts); both share ChatService.

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
let ctx: ReturnType<typeof createTestApp>;
let seller: TestUser;
let buyer: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  ctx = createTestApp(db, { CHAT_MESSAGE_MAX_LENGTH: '50', CHAT_RATE_LIMIT_MAX: '5' });
});
afterAll(async () => {
  await db.$disconnect();
  await close();
});
beforeEach(async () => {
  seller = await signIn(ctx, db, { name: 'Sam Seller' });
  buyer = await signIn(ctx, db, { name: 'Bea Buyer' });
  stranger = await signIn(ctx, db, { name: 'Stan Stranger' });
});

const api = () => request(ctx.app);

async function listingConversation(listingId: string, user = buyer) {
  const res = await api()
    .post(`/conversations/listing/${listingId}`)
    .set(authHeader(user.accessToken))
    .expect(200);
  return res.body.conversation as { id: string; viewerRole: string; otherParty: { id: string } };
}

function send(conversationId: string, user: TestUser, body: unknown) {
  return api()
    .post(`/conversations/${conversationId}/messages`)
    .set(authHeader(user.accessToken))
    .send({ body });
}

async function escrowOrder() {
  const listing = await createListing(db, seller.userId);
  const res = await api()
    .post('/orders')
    .set(authHeader(buyer.accessToken))
    .send({ listingId: listing.id, paymentMode: 'ESCROW' })
    .expect(201);
  return res.body.order.id as string;
}

describe('"message seller" conversations', () => {
  it('one per buyer per listing: asking again returns the same conversation', async () => {
    const listing = await createListing(db, seller.userId);
    const first = await listingConversation(listing.id);
    const second = await listingConversation(listing.id);
    expect(second.id).toBe(first.id);
    expect(first).toMatchObject({ viewerRole: 'buyer', otherParty: { id: seller.userId } });

    // Concurrent opens still produce one row (the partial unique index decides).
    const other = await createListing(db, seller.userId);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => listingConversation(other.id)),
    );
    expect(new Set(results.map((c) => c.id)).size).toBe(1);
    expect(await db.conversation.count({ where: { listingId: other.id } })).toBe(1);
  });

  it('different buyers get different conversations', async () => {
    const listing = await createListing(db, seller.userId);
    const a = await listingConversation(listing.id, buyer);
    const b = await listingConversation(listing.id, stranger);
    expect(a.id).not.toBe(b.id);
  });

  it('the seller cannot message themselves about their own listing', async () => {
    const listing = await createListing(db, seller.userId);
    const res = await api()
      .post(`/conversations/listing/${listing.id}`)
      .set(authHeader(seller.accessToken));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('cannot_message_own_listing');
  });

  it('a hidden or sold listing cannot start a new conversation, but an existing one stays', async () => {
    const listing = await createListing(db, seller.userId);
    const existing = await listingConversation(listing.id);
    await db.listing.update({ where: { id: listing.id }, data: { hiddenAt: new Date() } });

    expect((await listingConversation(listing.id)).id).toBe(existing.id);
    const fresh = await api()
      .post(`/conversations/listing/${listing.id}`)
      .set(authHeader(stranger.accessToken));
    expect(fresh.status).toBe(404);

    const sold = await createListing(db, seller.userId);
    await db.listing.update({ where: { id: sold.id }, data: { status: 'SOLD' } });
    const res = await api()
      .post(`/conversations/listing/${sold.id}`)
      .set(authHeader(buyer.accessToken));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('listing_unavailable');
  });
});

describe('order conversations', () => {
  it('one per order, open to its two parties only', async () => {
    const orderId = await escrowOrder();
    const a = await api()
      .post(`/conversations/order/${orderId}`)
      .set(authHeader(buyer.accessToken))
      .expect(200);
    const b = await api()
      .post(`/conversations/order/${orderId}`)
      .set(authHeader(seller.accessToken))
      .expect(200);
    expect(b.body.conversation.id).toBe(a.body.conversation.id);
    expect(a.body.conversation).toMatchObject({ kind: 'ORDER', orderId });

    const res = await api()
      .post(`/conversations/order/${orderId}`)
      .set(authHeader(stranger.accessToken));
    expect(res.status).toBe(404);
  });
});

describe('history access', () => {
  it('only participants can read or post; everyone else gets 404', async () => {
    const listing = await createListing(db, seller.userId);
    const c = await listingConversation(listing.id);
    await send(c.id, buyer, 'Is it still available?').expect(201);

    for (const path of [`/conversations/${c.id}`, `/conversations/${c.id}/messages`]) {
      const res = await api().get(path).set(authHeader(stranger.accessToken));
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('conversation_not_found');
    }
    expect((await send(c.id, stranger, 'hello')).status).toBe(404);
    // Admins are not participants either: chat is private to the two sides.
    const admin = await signIn(ctx, db, { admin: true });
    expect(
      (await api().get(`/conversations/${c.id}/messages`).set(authHeader(admin.accessToken)))
        .status,
    ).toBe(404);

    const mine = await api()
      .get(`/conversations/${c.id}/messages`)
      .set(authHeader(seller.accessToken))
      .expect(200);
    expect(mine.body.items.map((m: { body: string }) => m.body)).toEqual([
      'Is it still available?',
    ]);
  });

  it('requires a session', async () => {
    await api().get('/conversations').expect(401);
  });

  it('pages newest first with a cursor, without gaps or repeats', async () => {
    const listing = await createListing(db, seller.userId);
    const c = await listingConversation(listing.id);
    // Same timestamp for several rows: the id tiebreak must keep paging exact.
    const at = new Date('2026-12-18T10:00:00Z');
    await db.message.createMany({
      data: Array.from({ length: 7 }, (_, i) => ({
        conversationId: c.id,
        senderId: i % 2 ? seller.userId : buyer.userId,
        body: `m${i}`,
        createdAt: i < 4 ? at : new Date(at.getTime() + i * 1000),
      })),
    });

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: request.Response = await api()
        .get(`/conversations/${c.id}/messages`)
        .query({ limit: 3, ...(cursor ? { cursor } : {}) })
        .set(authHeader(buyer.accessToken))
        .expect(200);
      seen.push(...res.body.items.map((m: { body: string }) => m.body));
      cursor = res.body.nextCursor;
    } while (cursor);

    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect(seen.slice(0, 3)).toEqual(['m6', 'm5', 'm4']);
  });

  it('rejects a garbage cursor', async () => {
    const listing = await createListing(db, seller.userId);
    const c = await listingConversation(listing.id);
    const res = await api()
      .get(`/conversations/${c.id}/messages?cursor=nope`)
      .set(authHeader(buyer.accessToken));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_cursor');
  });

  it("lists the viewer's conversations, most recently active first", async () => {
    const quiet = await listingConversation((await createListing(db, seller.userId)).id);
    const busy = await listingConversation((await createListing(db, seller.userId)).id);
    await send(busy.id, buyer, 'hi').expect(201);
    const res = await api().get('/conversations').set(authHeader(buyer.accessToken)).expect(200);
    const ids = res.body.items.map((c: { id: string }) => c.id);
    expect(ids.indexOf(busy.id)).toBeLessThan(ids.indexOf(quiet.id));
    expect(res.body.items[0].lastMessage.body).toBe('hi');
    const theirs = await api().get('/conversations').set(authHeader(stranger.accessToken));
    expect(theirs.body.items).toEqual([]);
  });
});

describe('message validation and rate limit', () => {
  it('trims, refuses empty, too long and non-string bodies, strips control characters', async () => {
    const c = await listingConversation((await createListing(db, seller.userId)).id);
    expect((await send(c.id, buyer, '   ')).body.error).toBe('message_empty');
    const long = await send(c.id, buyer, 'x'.repeat(51));
    expect(long.status).toBe(400);
    expect(long.body).toMatchObject({ error: 'message_too_long', maxLength: 50 });
    expect((await send(c.id, buyer, 42)).body.error).toBe('message_invalid');

    const ok = await send(c.id, buyer, '  hi\u0000 there\r\nok  ').expect(201);
    expect(ok.body.message.body).toBe('hi there\nok');
    expect(await db.message.count({ where: { conversationId: c.id } })).toBe(1);
  });

  it('limits how fast one user can send', async () => {
    const c = await listingConversation((await createListing(db, seller.userId)).id);
    for (let i = 0; i < 5; i++) await send(c.id, buyer, `msg ${i}`).expect(201);
    const res = await send(c.id, buyer, 'one too many');
    expect(res.status).toBe(429);
    expect(res.body.error).toBe('rate_limited');
    expect(await db.message.count({ where: { conversationId: c.id } })).toBe(5);
    // Per user: the other side is unaffected.
    await send(c.id, seller, 'reply').expect(201);
  });
});

describe('notifications', () => {
  const unread = async (user: TestUser) =>
    (await api().get('/notifications/unread-count').set(authHeader(user.accessToken)).expect(200))
      .body.count as number;

  it('a new message notifies the other side once per conversation until read', async () => {
    const c = await listingConversation((await createListing(db, seller.userId)).id);
    await send(c.id, buyer, 'first').expect(201);
    await send(c.id, buyer, 'second').expect(201);

    expect(await unread(buyer)).toBe(0);
    expect(await unread(seller)).toBe(1);
    const list = await api().get('/notifications').set(authHeader(seller.accessToken)).expect(200);
    expect(list.body.items[0]).toMatchObject({
      type: 'NEW_MESSAGE',
      body: 'Bea Buyer: second',
      link: `/messages/${c.id}`,
      read: false,
    });

    await api().post(`/conversations/${c.id}/read`).set(authHeader(seller.accessToken)).expect(204);
    expect(await unread(seller)).toBe(0);
    await send(c.id, buyer, 'third').expect(201);
    expect(await unread(seller)).toBe(1);
  });

  it('order status changes notify the parties, not the actor', async () => {
    const orderId = await escrowOrder();
    const created = await db.notification.findMany({ where: { orderId } });
    expect(created.map((n) => n.userId)).toEqual([seller.userId]);

    await api()
      .post(`/orders/${orderId}/events`)
      .set(authHeader(buyer.accessToken))
      .send({ event: 'cancel' })
      .expect(200);
    const after = await db.notification.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });
    expect(after).toHaveLength(2);
    expect(after[1]).toMatchObject({ userId: seller.userId, type: 'ORDER_STATUS' });
    expect(after[1]!.body).toContain('was cancelled');
  });

  it('a dispute notifies the seller and the admins', async () => {
    const admin = await signIn(ctx, db, { admin: true });
    const orderId = await escrowOrder();
    // Straight to paid_held, as a captured payment would leave it.
    await db.order.update({
      where: { id: orderId },
      data: { status: 'paid_held', disputeDeadlineAt: new Date(Date.now() + 86_400_000) },
    });
    await api()
      .post(`/orders/${orderId}/dispute`)
      .set(authHeader(buyer.accessToken))
      .send({ reason: 'The calculator does not turn on.' })
      .expect(200);
    const rows = await db.notification.findMany({ where: { orderId, type: 'DISPUTE' } });
    const recipients = rows.map((r) => r.userId);
    // Every admin (earlier tests made others), the seller, and not the buyer who raised it.
    expect(recipients).toEqual(expect.arrayContaining([seller.userId, admin.userId]));
    expect(recipients).not.toContain(buyer.userId);
  });

  it('lists with a cursor, marks one or all read, and never touches other users', async () => {
    await db.notification.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({
        userId: buyer.userId,
        type: 'ORDER_STATUS' as const,
        body: `n${i}`,
        link: '/orders',
        createdAt: new Date(Date.now() - i * 1000),
      })),
    });
    const page1 = await api()
      .get('/notifications?limit=3')
      .set(authHeader(buyer.accessToken))
      .expect(200);
    expect(page1.body.items.map((n: { body: string }) => n.body)).toEqual(['n0', 'n1', 'n2']);
    const page2 = await api()
      .get(`/notifications?limit=3&cursor=${page1.body.nextCursor}`)
      .set(authHeader(buyer.accessToken))
      .expect(200);
    expect(page2.body.items.map((n: { body: string }) => n.body)).toEqual(['n3', 'n4']);
    expect(page2.body.nextCursor).toBeNull();

    const firstId = page1.body.items[0].id;
    // A stranger "reading" it changes nothing.
    await api()
      .post(`/notifications/${firstId}/read`)
      .set(authHeader(stranger.accessToken))
      .expect(204);
    expect(await unread(buyer)).toBe(5);
    await api()
      .post(`/notifications/${firstId}/read`)
      .set(authHeader(buyer.accessToken))
      .expect(204);
    expect(await unread(buyer)).toBe(4);
    await api().post('/notifications/read-all').set(authHeader(buyer.accessToken)).expect(204);
    expect(await unread(buyer)).toBe(0);
  });
});
