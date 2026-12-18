import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type TestUser,
  authHeader,
  cookieValue,
  createListing,
  createTestApp,
  createTestDb,
  signIn,
  skipCooldown,
} from '../test/helpers.js';

// Reports, the admin queue, hiding listings and banning users. The socket side
// of a ban (an open connection being dropped) is in chat/socket.test.ts.

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
let ctx: ReturnType<typeof createTestApp>;
let admin: TestUser;
let seller: TestUser;
let buyer: TestUser;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  ctx = createTestApp(db);
});
afterAll(async () => {
  await db.$disconnect();
  await close();
});
beforeEach(async () => {
  admin = await signIn(ctx, db, { admin: true });
  seller = await signIn(ctx, db, { name: 'Sam Seller' });
  buyer = await signIn(ctx, db, { name: 'Bea Buyer' });
});

const api = () => request(ctx.app);
const as = (user: TestUser) => authHeader(user.accessToken);

const report = (user: TestUser, body: object) => api().post('/reports').set(as(user)).send(body);
const hide = (listingId: string) =>
  api().post(`/admin/listings/${listingId}/hide`).set(as(admin)).send({ reason: 'Counterfeit' });
const ban = (userId: string) =>
  api().post(`/admin/users/${userId}/ban`).set(as(admin)).send({ reason: 'Scamming' });

const searchIds = async (user: TestUser, q: string) =>
  (await api().get(`/listings?q=${q}`).set(as(user)).expect(200)).body.items.map(
    (i: { id: string }) => i.id,
  );

describe('reports', () => {
  it('a user reports a listing or another user, with a reason', async () => {
    const listing = await createListing(db, seller.userId);
    const r1 = await report(buyer, {
      targetType: 'LISTING',
      targetId: listing.id,
      reason: 'SCAM',
      details: 'Asked me to pay outside the app',
    }).expect(201);
    expect(r1.body.report.status).toBe('OPEN');
    await report(buyer, {
      targetType: 'USER',
      targetId: seller.userId,
      reason: 'HARASSMENT',
    }).expect(201);
    expect(await db.report.count({ where: { reporterId: buyer.userId } })).toBe(2);
  });

  it('refuses self-reports, unknown targets, bad reasons, and duplicates while open', async () => {
    const listing = await createListing(db, seller.userId);
    expect(
      (await report(seller, { targetType: 'LISTING', targetId: listing.id, reason: 'SPAM' })).body
        .error,
    ).toBe('cannot_report_own_listing');
    expect(
      (await report(seller, { targetType: 'USER', targetId: seller.userId, reason: 'SPAM' })).body
        .error,
    ).toBe('cannot_report_self');
    expect(
      (
        await report(buyer, {
          targetType: 'USER',
          targetId: '00000000-0000-4000-8000-000000000000',
          reason: 'SPAM',
        })
      ).status,
    ).toBe(404);
    expect(
      (await report(buyer, { targetType: 'LISTING', targetId: listing.id, reason: 'BORED' }))
        .status,
    ).toBe(400);

    const body = { targetType: 'LISTING', targetId: listing.id, reason: 'SPAM' };
    await report(buyer, body).expect(201);
    const dup = await report(buyer, body);
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('already_reported');
  });

  it('the queue and every moderation action are admin-only', async () => {
    const listing = await createListing(db, seller.userId);
    expect((await api().get('/admin/reports').set(as(buyer))).status).toBe(403);
    expect((await api().get('/admin/moderation').set(as(buyer))).status).toBe(403);
    expect(
      (
        await api()
          .post(`/admin/listings/${listing.id}/hide`)
          .set(as(buyer))
          .send({ reason: 'mine now' })
      ).status,
    ).toBe(403);
    expect(
      (
        await api()
          .post(`/admin/users/${seller.userId}/ban`)
          .set(as(buyer))
          .send({ reason: 'x y z' })
      ).status,
    ).toBe(403);
  });

  it('hiding a listing resolves its open reports; dismissing closes one', async () => {
    const listing = await createListing(db, seller.userId);
    await report(buyer, { targetType: 'LISTING', targetId: listing.id, reason: 'SCAM' }).expect(
      201,
    );
    const queue = await api().get('/admin/reports').set(as(admin)).expect(200);
    const mine = queue.body.items.find(
      (r: { listing: { id: string } | null }) => r.listing?.id === listing.id,
    );
    expect(mine).toMatchObject({
      reason: 'SCAM',
      reporter: { id: buyer.userId },
      listing: { hidden: false, seller: { id: seller.userId } },
    });

    await hide(listing.id).expect(204);
    expect((await db.report.findUniqueOrThrow({ where: { id: mine.id } })).status).toBe('RESOLVED');

    const other = await report(buyer, {
      targetType: 'USER',
      targetId: seller.userId,
      reason: 'OTHER',
    }).expect(201);
    await api().post(`/admin/reports/${other.body.report.id}/dismiss`).set(as(admin)).expect(204);
    const again = await api().post(`/admin/reports/${other.body.report.id}/dismiss`).set(as(admin));
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('report_not_open');
  });
});

describe('hidden listings', () => {
  it('disappear from search, detail, and wishlists; come back on restore', async () => {
    const listing = await createListing(db, seller.userId, { title: 'Hideable theodolite' });
    await api().put(`/wishlist/${listing.id}`).set(as(buyer)).expect(204);
    expect(await searchIds(buyer, 'theodolite')).toContain(listing.id);

    await hide(listing.id).expect(204);
    expect(await searchIds(buyer, 'theodolite')).not.toContain(listing.id);
    expect((await api().get(`/listings/${listing.id}`).set(as(buyer))).status).toBe(404);
    expect((await api().get('/wishlist').set(as(buyer))).body.items).toEqual([]);
    // The seller still sees it, marked hidden; so does an admin.
    const own = await api().get(`/listings/${listing.id}`).set(as(seller)).expect(200);
    expect(own.body.listing.hidden).toBe(true);
    await api().get(`/listings/${listing.id}`).set(as(admin)).expect(200);

    await api().post(`/admin/listings/${listing.id}/restore`).set(as(admin)).expect(204);
    expect(await searchIds(buyer, 'theodolite')).toContain(listing.id);
    expect((await api().get('/wishlist').set(as(buyer))).body.items).toHaveLength(1);
  });

  it('cannot be bought', async () => {
    const listing = await createListing(db, seller.userId);
    await hide(listing.id).expect(204);
    const res = await api()
      .post('/orders')
      .set(as(buyer))
      .send({ listingId: listing.id, paymentMode: 'ESCROW' });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('listing_unavailable');
    expect(await db.order.count({ where: { listingId: listing.id } })).toBe(0);
  });

  it('an existing order on it continues through the state machine', async () => {
    const listing = await createListing(db, seller.userId, { cash: true });
    const created = await api()
      .post('/orders')
      .set(as(buyer))
      .send({ listingId: listing.id, paymentMode: 'CASH', acceptCashDisclaimer: true })
      .expect(201);
    const orderId = created.body.order.id;
    await hide(listing.id).expect(204);

    // Both parties can still see and act on the order.
    await api().get(`/orders/${orderId}`).set(as(buyer)).expect(200);
    for (const who of [buyer, seller]) {
      await api()
        .post(`/orders/${orderId}/events`)
        .set(as(who))
        .send({ event: 'confirm_meetup' })
        .expect(200);
    }
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('completed');
    // The order moved the listing on as usual, and it is still hidden.
    const after = await db.listing.findUniqueOrThrow({ where: { id: listing.id } });
    expect(after.status).toBe('SOLD');
    expect(after.hiddenAt).not.toBeNull();
  });
});

describe('banned users', () => {
  it('cuts off the existing session: access token, refresh token and every route', async () => {
    // Still valid before the ban.
    await api().get('/auth/me').set(as(buyer)).expect(200);
    await ban(buyer.userId).expect(204);

    // The unexpired access token stops working at once.
    const me = await api().get('/auth/me').set(as(buyer));
    expect(me.status).toBe(403);
    expect(me.body.error).toBe('account_banned');

    // Every refresh token is revoked, so the session cannot be renewed.
    expect(await db.refreshToken.count({ where: { userId: buyer.userId, revokedAt: null } })).toBe(
      0,
    );
    const refresh = await api()
      .post('/auth/refresh')
      .set('Cookie', `${ctx.config.cookie.name}=${buyer.refreshToken}`);
    expect(refresh.status).toBe(403);
    expect(refresh.body.error).toBe('account_banned');
  });

  it('cannot list, buy or chat', async () => {
    const listing = await createListing(db, seller.userId);
    const c = await api().post(`/conversations/listing/${listing.id}`).set(as(buyer)).expect(200);
    await ban(buyer.userId).expect(204);

    const create = await api().post('/listings').set(as(buyer)).send({
      title: 'Anything',
      description: 'Anything at all',
      pricePaise: 1000,
      categorySlug: 'other',
      condition: 'GOOD',
      location: 'Hostel 1',
    });
    expect(create.status).toBe(403);
    const buy = await api()
      .post('/orders')
      .set(as(buyer))
      .send({ listingId: listing.id, paymentMode: 'ESCROW' });
    expect(buy.status).toBe(403);
    const msg = await api()
      .post(`/conversations/${c.body.conversation.id}/messages`)
      .set(as(buyer))
      .send({ body: 'hello?' });
    expect(msg.status).toBe(403);
    expect(await db.message.count()).toBe(0);
  });

  it('cannot log in, even with a correct code', async () => {
    await ban(buyer.userId).expect(204);
    await skipCooldown(db, buyer.email);
    await api().post('/auth/request-otp').send({ email: buyer.email }).expect(202);
    const code = ctx.emailSender.lastCodeFor(buyer.email)!;
    const res = await api().post('/auth/verify-otp').send({ email: buyer.email, code });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('account_banned');
    expect(cookieValue(res, ctx.config.cookie.name)).toBeUndefined();
  });

  it("drops a banned seller's listings from search and blocks buying them", async () => {
    const listing = await createListing(db, seller.userId, { title: 'Banned sextant' });
    expect(await searchIds(buyer, 'sextant')).toContain(listing.id);
    await ban(seller.userId).expect(204);
    expect(await searchIds(buyer, 'sextant')).not.toContain(listing.id);
    const res = await api()
      .post('/orders')
      .set(as(buyer))
      .send({ listingId: listing.id, paymentMode: 'ESCROW' });
    expect(res.body.error).toBe('listing_unavailable');
  });

  it('resolves open reports about the user; unban restores access; admins cannot be banned', async () => {
    const r = await report(seller, {
      targetType: 'USER',
      targetId: buyer.userId,
      reason: 'SCAM',
    }).expect(201);
    await ban(buyer.userId).expect(204);
    expect((await db.report.findUniqueOrThrow({ where: { id: r.body.report.id } })).status).toBe(
      'RESOLVED',
    );
    const moderated = await api().get('/admin/moderation').set(as(admin)).expect(200);
    expect(moderated.body.bannedUsers.map((u: { id: string }) => u.id)).toContain(buyer.userId);

    await api().post(`/admin/users/${buyer.userId}/unban`).set(as(admin)).expect(204);
    // Their old refresh token stays revoked; a new login works.
    await skipCooldown(db, buyer.email);
    await api().post('/auth/request-otp').send({ email: buyer.email }).expect(202);
    const code = ctx.emailSender.lastCodeFor(buyer.email)!;
    await api().post('/auth/verify-otp').send({ email: buyer.email, code }).expect(200);

    const other = await signIn(ctx, db, { admin: true });
    expect((await ban(other.userId)).body.error).toBe('cannot_ban_admin');
    expect((await ban(admin.userId)).body.error).toBe('cannot_ban_self');
  });
});
