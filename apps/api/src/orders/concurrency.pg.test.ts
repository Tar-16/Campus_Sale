import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { MockGateway, RecordingWebhookDispatcher } from '../payments/mock/gateway.js';
import { MockPaymentProvider } from '../payments/mock/provider.js';
import { PaymentService } from '../payments/service.js';
import { pauseSweeps } from '../scripts/demo/pauseSweeps.js';
import { baseEnv } from '../test/helpers.js';
import { runSweep } from './queue.js';
import { createOrder } from './service.js';
import { type Actor, SYSTEM_ACTOR, orderTransition } from './stateMachine.js';
import { RecordingOrderScheduler, runTimeout } from './timeouts.js';

// Races that need real concurrency. PGlite runs every query on one connection,
// so two "simultaneous" transactions there are really sequential; these tests
// run against a real Postgres server with a connection pool instead.
//
// TEST_DATABASE_URL points at any database on a server where the user may
// CREATE DATABASE; each run creates and drops its own throwaway database.
// CI sets it (see .github/workflows/ci.yml). Locally, with Docker running:
//   TEST_DATABASE_URL=postgresql://campus:campus@localhost:5433/postgres npm test

const adminUrl = process.env['TEST_DATABASE_URL'];
const migrationsDir = fileURLToPath(new URL('../../prisma/migrations/', import.meta.url));
const OTHER_CATEGORY = '11111111-0000-4000-8000-000000000006';
const config = loadConfig(baseEnv);

describe.skipIf(!adminUrl)('concurrency on real Postgres', () => {
  const dbName = `campus_test_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const url = new URL(adminUrl ?? 'postgresql://unset');
  url.pathname = `/${dbName}`;
  let db: PrismaClient;
  let ctx: { db: PrismaClient; config: typeof config };

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);
    await admin.end();

    const setup = new pg.Client({ connectionString: url.toString() });
    await setup.connect();
    const dirs = readdirSync(migrationsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    for (const d of dirs)
      await setup.query(readFileSync(`${migrationsDir}${d}/migration.sql`, 'utf8'));
    await setup.end();

    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString(), max: 20 }) });
    ctx = { db, config };
  });

  afterAll(async () => {
    await db?.$disconnect();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.end();
  });

  let n = 0;
  const user = () =>
    db.user.create({ data: { email: `race${Date.now()}${n++}@college.edu`, name: 'R' } });
  const userActor = (userId: string): Actor => ({ type: 'user', userId, isAdmin: false });

  async function listing(sellerId: string, cash = false) {
    return db.listing.create({
      data: {
        sellerId,
        categoryId: OTHER_CATEGORY,
        title: 'Cooler',
        description: 'Works',
        pricePaise: 300000,
        condition: 'GOOD',
        location: 'Hostel 9',
        cashEnabled: cash,
        cashDisclaimerAcceptedAt: cash ? new Date() : null,
      },
    });
  }

  it('many buyers at once: exactly one order, the rest get listing_unavailable', async () => {
    for (let round = 0; round < 5; round++) {
      const seller = await user();
      const l = await listing(seller.id);
      const buyers = await Promise.all(Array.from({ length: 10 }, () => user()));

      const results = await Promise.allSettled(
        buyers.map((b) =>
          createOrder(ctx, { listingId: l.id, buyerId: b.id, paymentMode: 'ESCROW' }),
        ),
      );

      const won = results.filter((r) => r.status === 'fulfilled');
      const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(won).toHaveLength(1);
      for (const r of lost) {
        expect(r.reason).toMatchObject({ code: 'listing_unavailable', status: 409 });
      }
      expect(await db.order.count({ where: { listingId: l.id } })).toBe(1);
      expect((await db.listing.findUniqueOrThrow({ where: { id: l.id } })).status).toBe('RESERVED');
    }
  });

  it('buyer and seller confirming at the same instant still complete the order', async () => {
    // Without the row lock each side reads the other as unconfirmed, and the
    // order is left reserved with both confirmations recorded.
    for (let round = 0; round < 10; round++) {
      const [seller, buyer] = await Promise.all([user(), user()]);
      const l = await listing(seller.id, true);
      const order = await createOrder(ctx, {
        listingId: l.id,
        buyerId: buyer.id,
        paymentMode: 'CASH',
        acceptCashDisclaimer: true,
      });
      await Promise.all([
        orderTransition(ctx, order.id, 'confirm_meetup', userActor(buyer.id)),
        orderTransition(ctx, order.id, 'confirm_meetup', userActor(seller.id)),
      ]);
      const after = await db.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(after.status).toBe('completed');
      expect((await db.listing.findUniqueOrThrow({ where: { id: l.id } })).status).toBe('SOLD');
    }
  });

  it('a cancellation racing the timeout applies exactly one of them', async () => {
    for (let round = 0; round < 10; round++) {
      const [seller, buyer] = await Promise.all([user(), user()]);
      const l = await listing(seller.id);
      const order = await createOrder(ctx, {
        listingId: l.id,
        buyerId: buyer.id,
        paymentMode: 'ESCROW',
      });
      const late = { ...ctx, now: () => new Date(Date.now() + 16 * 60_000) };

      const [cancel, timeout] = await Promise.allSettled([
        orderTransition(late, order.id, 'cancel', userActor(buyer.id)),
        runTimeout(late, 'payment_timeout', order.id),
      ]);

      const after = await db.order.findUniqueOrThrow({ where: { id: order.id } });
      const transitions = await db.auditLog.count({
        where: { orderId: order.id, event: { not: 'create' } },
      });
      expect(transitions).toBe(1);
      if (after.status === 'cancelled') {
        expect(timeout).toEqual({ status: 'fulfilled', value: 'skipped' });
      } else {
        expect(after.status).toBe('expired');
        expect(cancel).toMatchObject({
          status: 'rejected',
          reason: { code: 'illegal_transition' },
        });
      }
    }
  });

  it('a duplicated timeout job applies once', async () => {
    const [seller, buyer] = await Promise.all([user(), user()]);
    const l = await listing(seller.id);
    const order = await createOrder(ctx, {
      listingId: l.id,
      buyerId: buyer.id,
      paymentMode: 'ESCROW',
    });
    const late = { ...ctx, now: () => new Date(Date.now() + 16 * 60_000) };
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () => runTimeout(late, 'payment_timeout', order.id)),
    );
    expect(outcomes.filter((o) => o === 'applied')).toHaveLength(1);
    expect(
      await db.auditLog.count({ where: { orderId: order.id, event: 'payment_timeout' } }),
    ).toBe(1);
    // A system transition on an order that is gone is still refused cleanly.
    await expect(
      orderTransition(late, order.id, 'payment_timeout', SYSTEM_ACTOR),
    ).rejects.toMatchObject({ code: 'illegal_transition' });
  });

  it('callback, webhook and its retry at the same instant capture exactly once', async () => {
    // Real parallel transactions: without the order row lock and the payment
    // re-check, two of these would each capture and the ledger would hold the
    // money twice.
    const provider = new MockPaymentProvider(config.payments.mockWebhookSecret, config.webOrigin);
    const payments = new PaymentService({
      db,
      config,
      provider,
      scheduler: new RecordingOrderScheduler(),
    });
    for (let round = 0; round < 10; round++) {
      const [seller, buyer] = await Promise.all([user(), user()]);
      const l = await listing(seller.id);
      const order = await createOrder(ctx, {
        listingId: l.id,
        buyerId: buyer.id,
        paymentMode: 'ESCROW',
      });
      const { payment } = await payments.createPayment(order.id, buyer.id, crypto.randomUUID());
      const hooks = new RecordingWebhookDispatcher();
      const gateway = new MockGateway(config.payments.mockWebhookSecret, hooks, 5);
      const result = gateway.complete(
        { providerPaymentId: payment.providerPaymentId, status: 'captured', amountPaise: 300000 },
        order.id,
      );
      const webhook = (i: number) =>
        payments.handleWebhook(
          Buffer.from(hooks.deliveries[i]!.rawBody),
          hooks.deliveries[i]!.signature,
        );

      const settled = await Promise.allSettled([
        payments.confirmCheckout(result),
        webhook(0),
        webhook(1),
        payments.confirmCheckout(result),
      ]);
      expect(settled.every((r) => r.status === 'fulfilled')).toBe(true);
      const after = await db.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(after.status).toBe('paid_held');
      expect(await db.ledgerEntry.count({ where: { orderId: order.id } })).toBe(2);
      expect(await db.webhookEvent.count({ where: { orderId: order.id } })).toBe(1);
      expect(provider.refunds).toEqual([]);
    }
  });

  it('a payment racing the payment timeout is either applied or refunded, never both', async () => {
    const provider = new MockPaymentProvider(config.payments.mockWebhookSecret, config.webOrigin);
    for (let round = 0; round < 10; round++) {
      const [seller, buyer] = await Promise.all([user(), user()]);
      const l = await listing(seller.id);
      const order = await createOrder(ctx, {
        listingId: l.id,
        buyerId: buyer.id,
        paymentMode: 'ESCROW',
      });
      const payments = new PaymentService({
        db,
        config,
        provider,
        scheduler: new RecordingOrderScheduler(),
      });
      const { payment } = await payments.createPayment(order.id, buyer.id, crypto.randomUUID());
      const late = { ...ctx, now: () => new Date(Date.now() + 16 * 60_000) };
      const [applied] = await Promise.all([
        payments.applyResult({
          providerPaymentId: payment.providerPaymentId,
          status: 'captured',
          amountPaise: 300000,
        }),
        runTimeout(late, 'payment_timeout', order.id),
      ]);
      const after = await db.order.findUniqueOrThrow({ where: { id: order.id } });
      const p = await db.payment.findUniqueOrThrow({ where: { id: payment.id } });
      if (applied.outcome === 'captured') {
        expect(after.status).toBe('paid_held');
        expect(p.status).toBe('captured');
      } else {
        expect(applied.outcome).toBe('refunded');
        expect(after.status).toBe('expired');
        expect(p.status).toBe('refunded');
      }
    }
  });

  it('a sweep leaves overdue orders alone while demo:reset is running', async () => {
    const [seller, buyer] = [await user(), await user()];
    const l = await listing(seller.id);
    // Created an hour ago, as demo:reset does it: overdue before it can be paid.
    const order = await createOrder(
      { ...ctx, now: () => new Date(Date.now() - 3_600_000) },
      { listingId: l.id, buyerId: buyer.id, paymentMode: 'ESCROW' },
    );
    const status = async () =>
      (await db.order.findUniqueOrThrow({ where: { id: order.id } })).status;
    let refundSweeps = 0;
    const sweep = () => runSweep(ctx, async () => ++refundSweeps);

    const resume = await pauseSweeps(url.toString());
    try {
      expect(await sweep()).toBe('paused');
      expect(await status()).toBe('pending_payment');
      expect(refundSweeps).toBe(0);
      // A second reset must not start on top of the first.
      await expect(pauseSweeps(url.toString(), 100)).rejects.toThrow(/Another demo:reset/);
    } finally {
      await resume();
    }

    // The server notices the closed connection a moment later.
    await expect.poll(sweep).not.toBe('paused');
    expect(await status()).toBe('expired');
    expect(refundSweeps).toBe(1);
  });
});
