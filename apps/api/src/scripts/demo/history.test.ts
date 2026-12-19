import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, createTestDb } from '../../test/helpers.js';
import { type DemoSummary, buildDemo } from './history.js';

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
let demo: DemoSummary;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  const { config, storage } = createTestApp(db);
  demo = await buildDemo({ db, config, storage, photos: 'real' });
}, 60_000);
afterAll(() => close());

describe('demo data', () => {
  it('has an order in every state', () => {
    expect(Object.keys(demo.orders).sort()).toEqual(
      [
        'cancelled',
        'completed',
        'disputed',
        'expired',
        'no_show',
        'paid_held',
        'pending_payment',
        'refunded',
        'reserved',
      ].sort(),
    );
    expect(demo.orders['completed']).toBeGreaterThanOrEqual(3);
    expect(demo.orders['disputed']).toBe(2);
    expect(demo.orders['paid_held']).toBe(2);
  });

  it('has reviews, messages, open reports, a hidden listing and a banned user', async () => {
    expect(demo.reviews).toBeGreaterThan(5);
    expect(demo.messages).toBeGreaterThan(10);
    expect(demo.openReports).toBe(2);
    expect(await db.listing.count({ where: { hiddenAt: { not: null } } })).toBe(1);
    expect(await db.user.count({ where: { bannedAt: { not: null } } })).toBe(1);
  });

  it('leaves no open order already past its deadline', async () => {
    const now = new Date();
    const overdue = await db.order.count({
      where: {
        OR: [
          { status: { in: ['pending_payment', 'reserved'] }, expiresAt: { lte: now } },
          { status: 'paid_held', disputeDeadlineAt: { lte: now } },
        ],
      },
    });
    expect(overdue).toBe(0);
  });

  it('dates the history in the past and in order', async () => {
    const orders = await db.order.findMany({
      include: {
        listing: true,
        auditLog: { orderBy: { createdAt: 'asc' } },
        ledgerEntries: true,
        reviews: true,
      },
    });
    for (const o of orders) {
      expect(o.createdAt > o.listing.createdAt, `${o.listing.title}: ordered after listed`).toBe(
        true,
      );
      expect(o.createdAt.getTime()).toBeLessThan(Date.now() - 30 * 60_000);
      expect(o.auditLog[0]!.event).toBe('create');
      expect(o.auditLog[0]!.createdAt >= o.createdAt).toBe(true);
      expect(o.auditLog.at(-1)!.toStatus).toBe(o.status);
      for (const later of [...o.ledgerEntries, ...o.reviews]) {
        expect(later.createdAt >= o.createdAt).toBe(true);
        expect(later.createdAt.getTime()).toBeLessThan(Date.now() - 30 * 60_000);
      }
    }
  });

  it('holds exactly the money of the open escrow orders', async () => {
    const lines = await db.ledgerEntry.findMany({ where: { account: 'ESCROW_HELD' } });
    const held = lines.reduce(
      (sum, l) => sum + (l.direction === 'CREDIT' ? l.amountPaise : -l.amountPaise),
      0,
    );
    const open = await db.order.aggregate({
      where: { status: { in: ['paid_held', 'disputed'] } },
      _sum: { amountPaise: true },
    });
    expect(held).toBe(open._sum.amountPaise);
    expect(await db.payment.count({ where: { status: 'refund_pending' } })).toBe(0);
  });
});
