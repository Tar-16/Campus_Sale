import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createTestDb, login, uniqueEmail } from '../test/helpers.js';
import { createOrder } from './service.js';
import { orderTransition } from './stateMachine.js';
import { runTimeout, sweepOverdueOrders } from './timeouts.js';

// Order creation, the HTTP API and the timeout jobs. The transition table itself
// is covered exhaustively in stateMachine.test.ts.

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
let ctx: ReturnType<typeof createTestApp>;
let seller: { accessToken: string; userId: string };
let buyer: { accessToken: string; userId: string };
let buyer2: { accessToken: string; userId: string };

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const OTHER_CATEGORY = '11111111-0000-4000-8000-000000000006';
const MINUTE = 60_000;

async function signIn() {
  const email = uniqueEmail();
  const session = await login(ctx, email);
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  return { accessToken: session.accessToken, userId: user.id };
}

async function listing(opts: { cash?: boolean } = {}) {
  return db.listing.create({
    data: {
      sellerId: seller.userId,
      categoryId: OTHER_CATEGORY,
      title: 'Scientific calculator',
      description: 'fx-991EX',
      pricePaise: 90000,
      condition: 'LIKE_NEW',
      location: 'Library',
      cashEnabled: opts.cash ?? false,
      cashDisclaimerAcceptedAt: opts.cash ? new Date('2026-12-01T00:00:00Z') : null,
    },
  });
}

function buy(token: string, body: Record<string, unknown>) {
  return request(ctx.app).post('/orders').set(auth(token)).send(body);
}

const listingStatus = async (id: string) =>
  (await db.listing.findUniqueOrThrow({ where: { id } })).status;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  ctx = createTestApp(db);
});
afterAll(async () => {
  await db.$disconnect();
  await close();
});
beforeEach(async () => {
  seller = await signIn();
  buyer = await signIn();
  buyer2 = await signIn();
  ctx.orderScheduler.scheduled.length = 0;
});

describe('POST /orders', () => {
  it('requires a session', async () => {
    await request(ctx.app).post('/orders').send({}).expect(401);
  });

  it('escrow: pending_payment, listing reserved, payment timeout scheduled', async () => {
    const l = await listing();
    const before = Date.now();
    const res = await buy(buyer.accessToken, { listingId: l.id, paymentMode: 'ESCROW' }).expect(
      201,
    );
    const order = res.body.order;
    expect(order).toMatchObject({
      status: 'pending_payment',
      paymentMode: 'ESCROW',
      amountPaise: 90000,
      viewerRole: 'buyer',
      allowedEvents: ['cancel'],
    });
    expect(await listingStatus(l.id)).toBe('RESERVED');

    const expiresAt = new Date(order.expiresAt).getTime();
    expect(expiresAt - before).toBeGreaterThanOrEqual(15 * MINUTE - 1000);
    expect(expiresAt - before).toBeLessThanOrEqual(15 * MINUTE + 5000);
    expect(ctx.orderScheduler.scheduled).toEqual([
      { kind: 'payment_timeout', orderId: order.id, runAt: new Date(order.expiresAt) },
    ]);

    const audit = await db.auditLog.findMany({ where: { orderId: order.id } });
    expect(audit).toMatchObject([
      { event: 'create', fromStatus: null, toStatus: 'pending_payment', actorType: 'buyer' },
    ]);
  });

  it('cash: reserved with both disclaimer acceptances, no-show scheduled after 48h', async () => {
    const l = await listing({ cash: true });
    const res = await buy(buyer.accessToken, {
      listingId: l.id,
      paymentMode: 'CASH',
      acceptCashDisclaimer: true,
    }).expect(201);
    expect(res.body.order.status).toBe('reserved');
    expect(res.body.order.allowedEvents.sort()).toEqual(['cancel', 'confirm_meetup']);

    const row = await db.order.findUniqueOrThrow({ where: { id: res.body.order.id } });
    expect(row.buyerDisclaimerAcceptedAt).not.toBeNull();
    // Copied from the listing, not "now".
    expect(row.sellerDisclaimerAcceptedAt).toEqual(l.cashDisclaimerAcceptedAt);
    expect(row.expiresAt!.getTime() - row.createdAt.getTime()).toBeCloseTo(48 * 60 * MINUTE, -4);
    expect(ctx.orderScheduler.scheduled[0]!.kind).toBe('no_show');
    expect(await listingStatus(l.id)).toBe('RESERVED');
  });

  it('cash requires the buyer to accept the disclaimer', async () => {
    const l = await listing({ cash: true });
    for (const accept of [undefined, false]) {
      const res = await buy(buyer.accessToken, {
        listingId: l.id,
        paymentMode: 'CASH',
        acceptCashDisclaimer: accept,
      }).expect(400);
      expect(res.body.error).toBe('cash_disclaimer_required');
    }
    expect(await db.order.count({ where: { listingId: l.id } })).toBe(0);
    expect(await listingStatus(l.id)).toBe('ACTIVE');
  });

  it('cash is refused on a listing that does not allow it', async () => {
    const l = await listing();
    const res = await buy(buyer.accessToken, {
      listingId: l.id,
      paymentMode: 'CASH',
      acceptCashDisclaimer: true,
    }).expect(400);
    expect(res.body.error).toBe('cash_not_enabled');
  });

  it('a seller cannot buy their own listing', async () => {
    const l = await listing();
    const res = await buy(seller.accessToken, { listingId: l.id, paymentMode: 'ESCROW' }).expect(
      403,
    );
    expect(res.body.error).toBe('cannot_buy_own_listing');
  });

  it('a second buyer gets a clean 409 while the first order is active', async () => {
    const l = await listing();
    await buy(buyer.accessToken, { listingId: l.id, paymentMode: 'ESCROW' }).expect(201);
    const res = await buy(buyer2.accessToken, { listingId: l.id, paymentMode: 'ESCROW' }).expect(
      409,
    );
    expect(res.body.error).toBe('listing_unavailable');
  });

  it('the partial unique index alone turns a racing insert into a 409', async () => {
    // Simulates the loser of a race: it read the listing as ACTIVE before the
    // winner committed. Only the database index can stop it here.
    const l = await listing();
    await createOrder(
      { db, config: ctx.config },
      {
        listingId: l.id,
        buyerId: buyer.userId,
        paymentMode: 'ESCROW',
      },
    );
    await db.listing.update({ where: { id: l.id }, data: { status: 'ACTIVE' } });
    await expect(
      createOrder(
        { db, config: ctx.config },
        {
          listingId: l.id,
          buyerId: buyer2.userId,
          paymentMode: 'ESCROW',
        },
      ),
    ).rejects.toMatchObject({ code: 'listing_unavailable', status: 409 });
    expect(await db.order.count({ where: { listingId: l.id } })).toBe(1);
  });

  it('two buyers at once: exactly one succeeds', async () => {
    const l = await listing();
    const results = await Promise.all([
      buy(buyer.accessToken, { listingId: l.id, paymentMode: 'ESCROW' }),
      buy(buyer2.accessToken, { listingId: l.id, paymentMode: 'ESCROW' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await db.order.count({ where: { listingId: l.id } })).toBe(1);
  });

  it('the listing can be bought again after the order is cancelled', async () => {
    const l = await listing();
    const first = await buy(buyer.accessToken, { listingId: l.id, paymentMode: 'ESCROW' });
    await request(ctx.app)
      .post(`/orders/${first.body.order.id}/events`)
      .set(auth(buyer.accessToken))
      .send({ event: 'cancel' })
      .expect(200);
    expect(await listingStatus(l.id)).toBe('ACTIVE');
    await buy(buyer2.accessToken, { listingId: l.id, paymentMode: 'ESCROW' }).expect(201);
  });

  it('refuses a removed listing and an unknown one', async () => {
    const l = await listing();
    await db.listing.update({ where: { id: l.id }, data: { status: 'REMOVED' } });
    expect(
      (await buy(buyer.accessToken, { listingId: l.id, paymentMode: 'ESCROW' }).expect(409)).body
        .error,
    ).toBe('listing_unavailable');
    expect(
      (
        await buy(buyer.accessToken, {
          listingId: crypto.randomUUID(),
          paymentMode: 'ESCROW',
        }).expect(404)
      ).body.error,
    ).toBe('listing_not_found');
  });

  it('still creates the order when scheduling the timeout fails', async () => {
    const failing = createTestApp(db);
    failing.orderScheduler.schedule = () => Promise.reject(new Error('redis down'));
    const session = await login(failing, uniqueEmail());
    const l = await listing();
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      await request(failing.app)
        .post('/orders')
        .set(auth(session.accessToken))
        .send({ listingId: l.id, paymentMode: 'ESCROW' })
        .expect(201);
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(1);
  });

  it('removing a listing with an active order is refused', async () => {
    const l = await listing();
    await buy(buyer.accessToken, { listingId: l.id, paymentMode: 'ESCROW' }).expect(201);
    await request(ctx.app).delete(`/listings/${l.id}`).set(auth(seller.accessToken)).expect(409);
  });
});

describe('order API', () => {
  async function cashOrder() {
    const l = await listing({ cash: true });
    const res = await buy(buyer.accessToken, {
      listingId: l.id,
      paymentMode: 'CASH',
      acceptCashDisclaimer: true,
    }).expect(201);
    return { listingId: l.id, orderId: res.body.order.id as string };
  }
  const event = (token: string, orderId: string, e: string) =>
    request(ctx.app).post(`/orders/${orderId}/events`).set(auth(token)).send({ event: e });

  it('lists orders on the Buying and Selling tabs', async () => {
    const { orderId } = await cashOrder();
    const buying = await request(ctx.app)
      .get('/orders?role=buying')
      .set(auth(buyer.accessToken))
      .expect(200);
    expect(buying.body.items.map((o: { id: string }) => o.id)).toEqual([orderId]);
    const selling = await request(ctx.app)
      .get('/orders?role=selling')
      .set(auth(seller.accessToken))
      .expect(200);
    expect(selling.body.items).toHaveLength(1);
    expect(selling.body.items[0]).toMatchObject({
      viewerRole: 'seller',
      buyer: { id: buyer.userId },
    });
    const none = await request(ctx.app)
      .get('/orders?role=selling')
      .set(auth(buyer.accessToken))
      .expect(200);
    expect(none.body.items).toEqual([]);
  });

  it('hides an order from everyone but its parties', async () => {
    const { orderId } = await cashOrder();
    await request(ctx.app).get(`/orders/${orderId}`).set(auth(buyer2.accessToken)).expect(404);
    const res = await event(buyer2.accessToken, orderId, 'cancel').expect(404);
    expect(res.body.error).toBe('order_not_found');
  });

  it('cash path: both confirm the meetup -> completed, listing sold', async () => {
    const { orderId, listingId } = await cashOrder();
    const first = await event(buyer.accessToken, orderId, 'confirm_meetup').expect(200);
    expect(first.body.order).toMatchObject({ status: 'reserved', allowedEvents: ['cancel'] });
    const second = await event(seller.accessToken, orderId, 'confirm_meetup').expect(200);
    expect(second.body.order).toMatchObject({ status: 'completed', allowedEvents: [] });
    expect(await listingStatus(listingId)).toBe('SOLD');
  });

  it('cash path: either side can cancel', async () => {
    for (const who of ['buyer', 'seller'] as const) {
      const { orderId, listingId } = await cashOrder();
      const token = who === 'buyer' ? buyer.accessToken : seller.accessToken;
      const res = await event(token, orderId, 'cancel').expect(200);
      expect(res.body.order.status).toBe('cancelled');
      expect(await listingStatus(listingId)).toBe('ACTIVE');
    }
  });

  it('refuses system events from users, and illegal ones, with stable codes', async () => {
    const { orderId } = await cashOrder();
    expect((await event(buyer.accessToken, orderId, 'no_show').expect(403)).body.error).toBe(
      'actor_not_allowed',
    );
    expect((await event(buyer.accessToken, orderId, 'raise_dispute').expect(409)).body.error).toBe(
      'illegal_transition',
    );
    expect((await event(buyer.accessToken, orderId, 'teleport').expect(400)).body.error).toBe(
      'invalid_request',
    );
  });

  it('the seller cannot cancel an unpaid escrow order', async () => {
    const l = await listing();
    const res = await buy(buyer.accessToken, { listingId: l.id, paymentMode: 'ESCROW' });
    expect(
      (await event(seller.accessToken, res.body.order.id, 'cancel').expect(403)).body.error,
    ).toBe('actor_not_allowed');
  });
});

describe('timeout jobs', () => {
  const tctx = (now: Date) => ({ db, config: ctx.config, now: () => now });
  const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

  async function escrowOrder() {
    const l = await listing();
    const res = await buy(buyer.accessToken, { listingId: l.id, paymentMode: 'ESCROW' });
    return { listingId: l.id, orderId: res.body.order.id as string };
  }
  async function cashOrder() {
    const l = await listing({ cash: true });
    const res = await buy(buyer.accessToken, {
      listingId: l.id,
      paymentMode: 'CASH',
      acceptCashDisclaimer: true,
    });
    return { listingId: l.id, orderId: res.body.order.id as string };
  }
  const state = async (orderId: string, listingId: string) => ({
    status: (await db.order.findUniqueOrThrow({ where: { id: orderId } })).status,
    listing: await listingStatus(listingId),
    audit: await db.auditLog.count({ where: { orderId } }),
  });

  it('expires an unpaid escrow order after the timeout and releases the listing', async () => {
    const { orderId, listingId } = await escrowOrder();
    expect(await runTimeout(tctx(later(16)), 'payment_timeout', orderId)).toBe('applied');
    expect(await state(orderId, listingId)).toEqual({
      status: 'expired',
      listing: 'ACTIVE',
      audit: 2,
    });
  });

  it('marks a cash reservation no_show after 48h', async () => {
    const { orderId, listingId } = await cashOrder();
    expect(await runTimeout(tctx(later(47 * 60)), 'no_show', orderId)).toBe('skipped');
    expect(await runTimeout(tctx(later(48 * 60 + 1)), 'no_show', orderId)).toBe('applied');
    expect(await state(orderId, listingId)).toEqual({
      status: 'no_show',
      listing: 'ACTIVE',
      audit: 2,
    });
  });

  it('does nothing when it fires early', async () => {
    const { orderId, listingId } = await escrowOrder();
    const before = await state(orderId, listingId);
    expect(await runTimeout(tctx(later(14)), 'payment_timeout', orderId)).toBe('skipped');
    expect(await state(orderId, listingId)).toEqual(before);
  });

  it('does nothing when the order has already moved on', async () => {
    // Buyer cancelled; then the job fires.
    const a = await escrowOrder();
    await orderTransition({ db, config: ctx.config }, a.orderId, 'cancel', {
      type: 'user',
      userId: buyer.userId,
      isAdmin: false,
    });
    const afterCancel = await state(a.orderId, a.listingId);
    expect(await runTimeout(tctx(later(16)), 'payment_timeout', a.orderId)).toBe('skipped');
    expect(await state(a.orderId, a.listingId)).toEqual(afterCancel);

    // Cash meetup completed; then the no-show job fires.
    const b = await cashOrder();
    for (const userId of [buyer.userId, seller.userId]) {
      await orderTransition({ db, config: ctx.config }, b.orderId, 'confirm_meetup', {
        type: 'user',
        userId,
        isAdmin: false,
      });
    }
    const afterMeetup = await state(b.orderId, b.listingId);
    expect(afterMeetup.status).toBe('completed');
    expect(await runTimeout(tctx(later(49 * 60)), 'no_show', b.orderId)).toBe('skipped');
    expect(await state(b.orderId, b.listingId)).toEqual(afterMeetup);
  });

  it('is safe to run twice (retried or duplicated job)', async () => {
    const { orderId, listingId } = await escrowOrder();
    expect(await runTimeout(tctx(later(16)), 'payment_timeout', orderId)).toBe('applied');
    const once = await state(orderId, listingId);
    expect(await runTimeout(tctx(later(17)), 'payment_timeout', orderId)).toBe('skipped');
    expect(await state(orderId, listingId)).toEqual(once);
  });

  it('a later buyer is not affected by an old order timing out', async () => {
    // Order A expires, B reserves the listing, A's duplicate job fires again.
    const a = await escrowOrder();
    await runTimeout(tctx(later(16)), 'payment_timeout', a.orderId);
    const b = await buy(buyer2.accessToken, {
      listingId: a.listingId,
      paymentMode: 'ESCROW',
    }).expect(201);
    await runTimeout(tctx(later(17)), 'payment_timeout', a.orderId);
    expect((await db.order.findUniqueOrThrow({ where: { id: b.body.order.id } })).status).toBe(
      'pending_payment',
    );
    expect(await listingStatus(a.listingId)).toBe('RESERVED');
  });

  it('ignores an unknown order id', async () => {
    expect(await runTimeout(tctx(later(16)), 'payment_timeout', crypto.randomUUID())).toBe(
      'skipped',
    );
  });

  it('the sweep times out every overdue order and only those', async () => {
    const overdueEscrow = await escrowOrder();
    const overdueCash = await cashOrder();
    await db.order.update({
      where: { id: overdueCash.orderId },
      data: { expiresAt: new Date(Date.now() - MINUTE) },
    });
    const now = later(16); // escrow is overdue, the cash one only because we moved it
    const notDue = await cashOrder();

    await sweepOverdueOrders(tctx(now));
    expect((await state(overdueEscrow.orderId, overdueEscrow.listingId)).status).toBe('expired');
    expect((await state(overdueCash.orderId, overdueCash.listingId)).status).toBe('no_show');
    expect((await state(notDue.orderId, notDue.listingId)).status).toBe('reserved');

    // Nothing is left for a second sweep.
    const again = await sweepOverdueOrders(tctx(now));
    expect(again.applied).toBe(0);
  });
});
