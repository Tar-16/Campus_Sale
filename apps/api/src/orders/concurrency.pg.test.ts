import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { baseEnv } from '../test/helpers.js';
import { createOrder } from './service.js';
import { type Actor, SYSTEM_ACTOR, orderTransition } from './stateMachine.js';
import { runTimeout } from './timeouts.js';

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
  let db: PrismaClient;
  let ctx: { db: PrismaClient; config: typeof config };

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);
    await admin.end();

    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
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
});
