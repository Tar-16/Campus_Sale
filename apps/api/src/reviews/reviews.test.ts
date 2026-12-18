import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type TestUser,
  authHeader,
  completedCashOrder,
  createListing,
  createTestApp,
  createTestDb,
  signIn,
} from '../test/helpers.js';

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
let ctx: ReturnType<typeof createTestApp>;
let seller: TestUser;
let buyer: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  ctx = createTestApp(db);
});
afterAll(async () => {
  await db.$disconnect();
  await close();
});
beforeEach(async () => {
  seller = await signIn(ctx, db, { name: 'Sam Seller' });
  buyer = await signIn(ctx, db, { name: 'Bea Buyer' });
  stranger = await signIn(ctx, db);
});

const review = (orderId: string, user: TestUser, body: object) =>
  request(ctx.app).post(`/orders/${orderId}/reviews`).set(authHeader(user.accessToken)).send(body);

describe('review eligibility', () => {
  it('requires a completed order', async () => {
    const listing = await createListing(db, seller.userId, { cash: true });
    const created = await request(ctx.app)
      .post('/orders')
      .set(authHeader(buyer.accessToken))
      .send({ listingId: listing.id, paymentMode: 'CASH', acceptCashDisclaimer: true })
      .expect(201);
    const res = await review(created.body.order.id, buyer, { rating: 5 });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'order_not_completed', status: 'reserved' });

    // A cancelled order never becomes reviewable either.
    await request(ctx.app)
      .post(`/orders/${created.body.order.id}/events`)
      .set(authHeader(seller.accessToken))
      .send({ event: 'cancel' })
      .expect(200);
    expect((await review(created.body.order.id, seller, { rating: 1 })).status).toBe(409);
    expect(await db.review.count({ where: { orderId: created.body.order.id } })).toBe(0);
  });

  it('only the two parties can review; others get 404', async () => {
    const { orderId } = await completedCashOrder(ctx, db, seller, buyer);
    const res = await review(orderId, stranger, { rating: 1, text: 'never bought this' });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('order_not_found');
  });

  it('each side reviews the other, with reviewee and role taken from the order', async () => {
    const { orderId } = await completedCashOrder(ctx, db, seller, buyer);
    const byBuyer = await review(orderId, buyer, { rating: 4, text: '  Smooth handover ' }).expect(
      201,
    );
    expect(byBuyer.body.review).toMatchObject({
      rating: 4,
      text: 'Smooth handover',
      revieweeId: seller.userId,
      revieweeRole: 'SELLER',
      reviewer: { id: buyer.userId, name: 'Bea Buyer' },
    });
    // Extra fields in the body cannot redirect the review.
    const bySeller = await review(orderId, seller, {
      rating: 5,
      revieweeId: stranger.userId,
    }).expect(201);
    expect(bySeller.body.review).toMatchObject({
      revieweeId: buyer.userId,
      revieweeRole: 'BUYER',
      text: '',
    });
  });

  it('rejects ratings outside 1-5 and non-integers', async () => {
    const { orderId } = await completedCashOrder(ctx, db, seller, buyer);
    for (const rating of [0, 6, 3.5, '5', undefined]) {
      expect((await review(orderId, buyer, { rating })).status).toBe(400);
    }
    expect((await review(orderId, buyer, { rating: 3, text: 'x'.repeat(1001) })).status).toBe(400);
  });
});

describe('one review per side per order', () => {
  it('a second review by the same side is refused, even when sent at the same time', async () => {
    const { orderId } = await completedCashOrder(ctx, db, seller, buyer);
    const results = await Promise.all([
      review(orderId, buyer, { rating: 5 }),
      review(orderId, buyer, { rating: 1 }),
      review(orderId, buyer, { rating: 3 }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(results.find((r) => r.status === 409)!.body.error).toBe('already_reviewed');
    expect(await db.review.count({ where: { orderId, reviewerId: buyer.userId } })).toBe(1);
  });

  it('GET says whether the viewer can still review', async () => {
    const { orderId } = await completedCashOrder(ctx, db, seller, buyer);
    const get = (u: TestUser) =>
      request(ctx.app).get(`/orders/${orderId}/reviews`).set(authHeader(u.accessToken));
    expect((await get(buyer)).body).toEqual({ items: [], canReview: true });
    await review(orderId, buyer, { rating: 5 }).expect(201);
    expect((await get(buyer)).body.canReview).toBe(false);
    expect((await get(seller)).body).toMatchObject({ canReview: true, items: [{ rating: 5 }] });
    expect((await get(stranger)).status).toBe(404);
  });
});

describe('seller rating', () => {
  it('averages reviews received as a seller, on listings, search and the profile', async () => {
    const buyer2 = await signIn(ctx, db);
    const o1 = await completedCashOrder(ctx, db, seller, buyer);
    const o2 = await completedCashOrder(ctx, db, seller, buyer2);
    await review(o1.orderId, buyer, { rating: 5 }).expect(201);
    await review(o2.orderId, buyer2, { rating: 4 }).expect(201);
    // A review of the seller AS A BUYER does not count towards their seller rating.
    const o3 = await completedCashOrder(ctx, db, buyer, seller);
    await review(o3.orderId, buyer, { rating: 1 }).expect(201);

    const expected = { average: 4.5, count: 2 };
    const live = await createListing(db, seller.userId, { title: 'Rated drafter' });

    const detail = await request(ctx.app)
      .get(`/listings/${live.id}`)
      .set(authHeader(stranger.accessToken))
      .expect(200);
    expect(detail.body.listing.seller.rating).toEqual(expected);

    const search = await request(ctx.app)
      .get('/listings?q=drafter')
      .set(authHeader(stranger.accessToken))
      .expect(200);
    const hit = search.body.items.find((i: { id: string }) => i.id === live.id);
    expect(hit.seller.rating).toEqual(expected);

    const profile = await request(ctx.app)
      .get(`/users/${seller.userId}`)
      .set(authHeader(stranger.accessToken))
      .expect(200);
    expect(profile.body.sellerRating).toEqual(expected);
    expect(profile.body.reviews).toHaveLength(2);
    expect(profile.body.listings.map((l: { id: string }) => l.id)).toContain(live.id);
    expect(profile.body.user).toEqual({
      id: seller.userId,
      name: 'Sam Seller',
      memberSince: expect.any(String),
    });
  });

  it('no reviews: null average and zero count', async () => {
    const profile = await request(ctx.app)
      .get(`/users/${seller.userId}`)
      .set(authHeader(buyer.accessToken))
      .expect(200);
    expect(profile.body.sellerRating).toEqual({ average: null, count: 0 });
  });
});
