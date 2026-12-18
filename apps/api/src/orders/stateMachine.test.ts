import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import type { OrderStatus, PaymentMode } from '../generated/prisma/enums.js';
import { postCapture } from '../payments/ledger.js';
import { baseEnv, createTestDb } from '../test/helpers.js';
import {
  type Actor,
  ORDER_EVENTS,
  type OrderEvent,
  SYSTEM_ACTOR,
  TRANSITIONS,
  type TransitionOptions,
  allowedEvents,
  findTransition,
  orderTransition,
} from './stateMachine.js';

// The state machine against a real (in-process) Postgres. Each test builds its
// own users, listing and order, because audit_log is append-only and orders can
// therefore never be cleaned up.

let db: Awaited<ReturnType<typeof createTestDb>>['db'];
let close: () => Promise<void>;
const config = loadConfig(baseEnv);
const NOW = new Date('2026-12-18T12:00:00Z');
const ctx = () => ({ db, config, now: () => NOW });
const OTHER_CATEGORY = '11111111-0000-4000-8000-000000000006';
const HOUR = 3_600_000;

const STATUSES_BY_MODE: Record<PaymentMode, OrderStatus[]> = {
  ESCROW: [
    'pending_payment',
    'paid_held',
    'disputed',
    'completed',
    'refunded',
    'expired',
    'cancelled',
  ],
  CASH: ['reserved', 'completed', 'cancelled', 'no_show'],
};
const ACTIVE: OrderStatus[] = ['pending_payment', 'paid_held', 'disputed', 'reserved'];

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});
afterAll(async () => {
  await db.$disconnect();
  await close();
});

let n = 0;
async function user(role: 'STUDENT' | 'ADMIN' = 'STUDENT') {
  return db.user.create({ data: { email: `sm${Date.now()}${n++}@college.edu`, name: 'U', role } });
}

interface Setup {
  orderId: string;
  listingId: string;
  /** The order's payment: open for pending_payment, captured for paid_held/disputed. */
  paymentId: string | null;
  actors: Record<'buyer' | 'seller' | 'stranger' | 'admin' | 'system', Actor>;
}

/**
 * An order placed directly in `status`, with whatever deadlines make every
 * guard on that status pass by default. Bypasses the state machine on purpose:
 * it is the thing under test.
 */
async function setup(
  mode: PaymentMode,
  status: OrderStatus,
  extra: Partial<{
    expiresAt: Date | null;
    disputeDeadlineAt: Date | null;
    buyerConfirmedAt: Date | null;
    sellerConfirmedAt: Date | null;
  }> = {},
  event?: OrderEvent,
): Promise<Setup> {
  const [buyer, seller, stranger, admin] = await Promise.all([
    user(),
    user(),
    user(),
    user('ADMIN'),
  ]);
  const listing = await db.listing.create({
    data: {
      sellerId: seller.id,
      categoryId: OTHER_CATEGORY,
      title: 'Desk lamp',
      description: 'Works',
      pricePaise: 50000,
      condition: 'GOOD',
      location: 'Hostel 2',
      cashEnabled: mode === 'CASH',
      cashDisclaimerAcceptedAt: mode === 'CASH' ? NOW : null,
      status: ACTIVE.includes(status) ? 'RESERVED' : status === 'completed' ? 'SOLD' : 'ACTIVE',
    },
  });
  // Raising a dispute needs an open window; auto-release needs a closed one.
  const disputeDeadlineAt =
    status === 'paid_held'
      ? new Date(NOW.getTime() + (event === 'auto_release' ? -HOUR : HOUR))
      : null;
  const order = await db.order.create({
    data: {
      listingId: listing.id,
      buyerId: buyer.id,
      sellerId: seller.id,
      status,
      paymentMode: mode,
      amountPaise: 50000,
      buyerDisclaimerAcceptedAt: mode === 'CASH' ? NOW : null,
      sellerDisclaimerAcceptedAt: mode === 'CASH' ? NOW : null,
      // Already past due, so timeouts are allowed unless a test says otherwise.
      expiresAt: new Date(NOW.getTime() - 1000),
      disputeDeadlineAt,
      ...extra,
    },
  });
  // Escrow money as the real flow leaves it: an open attempt while unpaid, a
  // captured payment and its ledger capture once paid.
  let paymentId: string | null = null;
  if (mode === 'ESCROW' && ['pending_payment', 'paid_held', 'disputed'].includes(status)) {
    const captured = status !== 'pending_payment';
    const key = crypto.randomUUID();
    const payment = await db.payment.create({
      data: {
        orderId: order.id,
        provider: 'mock',
        providerPaymentId: `pay_${key}`,
        checkoutUrl: 'http://web.test/checkout',
        idempotencyKey: key,
        amountPaise: 50000,
        status: captured ? 'captured' : 'created',
        capturedAt: captured ? NOW : null,
      },
    });
    paymentId = payment.id;
    if (captured) {
      await db.$transaction((tx) =>
        postCapture(tx, { orderId: order.id, paymentId: payment.id, amountPaise: 50000 }),
      );
    }
  }
  const u = (id: string, isAdmin = false): Actor => ({ type: 'user', userId: id, isAdmin });
  return {
    orderId: order.id,
    listingId: listing.id,
    paymentId,
    actors: {
      buyer: u(buyer.id),
      seller: u(seller.id),
      stranger: u(stranger.id),
      admin: u(admin.id, true),
      system: SYSTEM_ACTOR,
    },
  };
}

/** The server-side proof a transition requires (payment id, verified handover code). */
const proofFor = (t: { requires?: string }, s: Setup): TransitionOptions =>
  t.requires === 'payment'
    ? { paymentId: s.paymentId! }
    : t.requires === 'handover_code'
      ? { handoverCodeVerified: true }
      : {};

const snapshot = async (s: Setup) => ({
  order: await db.order.findUniqueOrThrow({ where: { id: s.orderId } }),
  listing: (await db.listing.findUniqueOrThrow({ where: { id: s.listingId } })).status,
  audit: await db.auditLog.count({ where: { orderId: s.orderId } }),
});

const expectedListing: Partial<Record<OrderStatus, string>> = {
  completed: 'SOLD',
  expired: 'ACTIVE',
  cancelled: 'ACTIVE',
  refunded: 'ACTIVE',
  no_show: 'ACTIVE',
  paid_held: 'RESERVED',
  disputed: 'RESERVED',
};

describe('every legal transition', () => {
  it.each(TRANSITIONS.map((t) => [`${t.mode} ${t.from} --${t.event}--> ${t.to}`, t] as const))(
    '%s',
    async (_name, t) => {
      for (const role of t.actors) {
        const s = await setup(t.mode, t.from, {}, t.event);
        if (t.bothConfirm) {
          // One side confirming records it but does not move the order...
          const other = role === 'buyer' ? 'seller' : 'buyer';
          const first = await orderTransition(ctx(), s.orderId, t.event, s.actors[other]);
          expect(first.statusChanged).toBe(false);
          expect(first.order.status).toBe(t.from);
          expect((await snapshot(s)).listing).toBe('RESERVED');
        }
        const result = await orderTransition(
          ctx(),
          s.orderId,
          t.event,
          s.actors[role],
          proofFor(t, s),
        );
        expect(result.order.status).toBe(t.to);
        expect(result.statusChanged).toBe(true);

        const after = await snapshot(s);
        expect(after.order.status).toBe(t.to);
        expect(after.listing).toBe(expectedListing[t.to]);

        const log = await db.auditLog.findMany({
          where: { orderId: s.orderId },
          orderBy: { createdAt: 'asc' },
        });
        const last = log.at(-1)!;
        expect(last).toMatchObject({ event: t.event, fromStatus: t.from, toStatus: t.to });
        expect(last.actorType).toBe(role);
        expect(last.actorId).toBe(
          role === 'system' ? null : (s.actors[role] as { userId: string }).userId,
        );
        expect(log).toHaveLength(t.bothConfirm ? 2 : 1);
      }
    },
  );

  it('payment capture starts the dispute window from config', async () => {
    const s = await setup('ESCROW', 'pending_payment');
    const { order } = await orderTransition(ctx(), s.orderId, 'payment_captured', SYSTEM_ACTOR, {
      paymentId: s.paymentId!,
    });
    expect(order.disputeDeadlineAt!.getTime() - NOW.getTime()).toBe(
      config.orders.disputeWindowDays * 24 * HOUR,
    );
  });
});

describe('every illegal transition', () => {
  // Every (mode, status, event) the doc does not list, terminal states included.
  const illegal = (Object.keys(STATUSES_BY_MODE) as PaymentMode[]).flatMap((mode) =>
    STATUSES_BY_MODE[mode].flatMap((status) =>
      ORDER_EVENTS.filter((event) => !findTransition(mode, status, event)).map(
        (event) => [mode, status, event] as const,
      ),
    ),
  );

  it('covers a meaningful number of combinations', () => {
    expect(illegal.length).toBeGreaterThan(80);
  });

  it.each(illegal)('%s %s --%s--> rejected', async (mode, status, event) => {
    const s = await setup(mode, status);
    const before = await snapshot(s);
    // Even the most privileged actor is refused: legality is checked first.
    for (const actor of Object.values(s.actors)) {
      await expect(orderTransition(ctx(), s.orderId, event, actor)).rejects.toMatchObject({
        code: 'illegal_transition',
        status: 409,
      });
    }
    expect(await snapshot(s)).toEqual(before);
  });
});

describe('wrong actor', () => {
  const cases = TRANSITIONS.flatMap((t) =>
    (['buyer', 'seller', 'stranger', 'admin', 'system'] as const)
      .filter((r) => !(t.actors as readonly string[]).includes(r))
      .map((r) => [`${t.mode} ${t.from} --${t.event}--> by ${r}`, t, r] as const),
  );

  it.each(cases)('%s is refused', async (_name, t, role) => {
    const s = await setup(t.mode, t.from, {}, t.event);
    const before = await snapshot(s);
    await expect(
      orderTransition(ctx(), s.orderId, t.event, s.actors[role], proofFor(t, s)),
    ).rejects.toMatchObject({
      code: 'actor_not_allowed',
      status: 403,
    });
    expect(await snapshot(s)).toEqual(before);
  });
});

describe('guards', () => {
  it('a timeout before the deadline is refused', async () => {
    for (const [mode, status, event] of [
      ['ESCROW', 'pending_payment', 'payment_timeout'],
      ['CASH', 'reserved', 'no_show'],
    ] as const) {
      const s = await setup(mode, status, { expiresAt: new Date(NOW.getTime() + HOUR) });
      await expect(orderTransition(ctx(), s.orderId, event, SYSTEM_ACTOR)).rejects.toMatchObject({
        code: 'not_due',
      });
      expect((await snapshot(s)).order.status).toBe(status);
    }
  });

  it('a dispute after the window is refused', async () => {
    const s = await setup('ESCROW', 'paid_held', {
      disputeDeadlineAt: new Date(NOW.getTime() - 1),
    });
    await expect(
      orderTransition(ctx(), s.orderId, 'raise_dispute', s.actors.buyer),
    ).rejects.toMatchObject({ code: 'dispute_window_closed' });
  });

  it('auto-release inside the window is refused', async () => {
    const s = await setup('ESCROW', 'paid_held');
    await expect(
      orderTransition(ctx(), s.orderId, 'auto_release', SYSTEM_ACTOR),
    ).rejects.toMatchObject({ code: 'not_due' });
  });

  it('an escrow order cannot be cancelled once the handover has started', async () => {
    const s = await setup('ESCROW', 'paid_held', { buyerConfirmedAt: NOW });
    await expect(
      orderTransition(ctx(), s.orderId, 'cancel', s.actors.seller),
    ).rejects.toMatchObject({ code: 'handover_in_progress' });
  });

  it('confirming twice is refused and changes nothing', async () => {
    const s = await setup('CASH', 'reserved');
    await orderTransition(ctx(), s.orderId, 'confirm_meetup', s.actors.buyer);
    const before = await snapshot(s);
    await expect(
      orderTransition(ctx(), s.orderId, 'confirm_meetup', s.actors.buyer),
    ).rejects.toMatchObject({ code: 'already_confirmed' });
    expect(await snapshot(s)).toEqual(before);
  });

  it('payment capture needs the payment being applied', async () => {
    const s = await setup('ESCROW', 'pending_payment', {
      expiresAt: new Date(NOW.getTime() + HOUR),
    });
    const before = await snapshot(s);
    await expect(
      orderTransition(ctx(), s.orderId, 'payment_captured', SYSTEM_ACTOR),
    ).rejects.toMatchObject({ code: 'payment_required' });
    expect(await snapshot(s)).toEqual(before);
  });

  it("the seller cannot complete an escrow order without the buyer's handover code", async () => {
    const s = await setup('ESCROW', 'paid_held');
    const before = await snapshot(s);
    await expect(
      orderTransition(ctx(), s.orderId, 'confirm_handover', s.actors.seller),
    ).rejects.toMatchObject({ code: 'handover_code_required', status: 409 });
    expect(await snapshot(s)).toEqual(before);
    // ...and the buyer cannot confirm it at all: their confirmation is the code.
    await expect(
      orderTransition(ctx(), s.orderId, 'confirm_handover', s.actors.buyer, {
        handoverCodeVerified: true,
      }),
    ).rejects.toMatchObject({ code: 'actor_not_allowed' });
  });

  it('an unknown order is a 404', async () => {
    await expect(
      orderTransition(ctx(), crypto.randomUUID(), 'cancel', SYSTEM_ACTOR),
    ).rejects.toMatchObject({ code: 'order_not_found', status: 404 });
  });

  it('a cancelled order does not reactivate a listing that was removed meanwhile', async () => {
    const s = await setup('CASH', 'reserved');
    await db.listing.update({ where: { id: s.listingId }, data: { status: 'REMOVED' } });
    await orderTransition(ctx(), s.orderId, 'cancel', s.actors.buyer);
    expect((await snapshot(s)).listing).toBe('REMOVED');
  });
});

describe('allowedEvents', () => {
  it('lists exactly what each role may do now', async () => {
    const s = await setup('CASH', 'reserved', { expiresAt: new Date(NOW.getTime() + HOUR) });
    const order = await db.order.findUniqueOrThrow({ where: { id: s.orderId } });
    expect(allowedEvents(order, s.actors.buyer, NOW).sort()).toEqual(['cancel', 'confirm_meetup']);
    expect(allowedEvents(order, s.actors.seller, NOW).sort()).toEqual(['cancel', 'confirm_meetup']);
    expect(allowedEvents(order, s.actors.stranger, NOW)).toEqual([]);
    expect(allowedEvents(order, s.actors.admin, NOW)).toEqual([]);

    await orderTransition(ctx(), s.orderId, 'confirm_meetup', s.actors.buyer);
    const confirmed = await db.order.findUniqueOrThrow({ where: { id: s.orderId } });
    expect(allowedEvents(confirmed, s.actors.buyer, NOW)).toEqual(['cancel']);
    expect(allowedEvents(confirmed, s.actors.seller, NOW).sort()).toEqual([
      'cancel',
      'confirm_meetup',
    ]);
  });

  it('only the buyer may cancel an unpaid escrow order', async () => {
    const s = await setup('ESCROW', 'pending_payment', {
      expiresAt: new Date(NOW.getTime() + HOUR),
    });
    const order = await db.order.findUniqueOrThrow({ where: { id: s.orderId } });
    expect(allowedEvents(order, s.actors.buyer, NOW)).toEqual(['cancel']);
    expect(allowedEvents(order, s.actors.seller, NOW)).toEqual([]);
  });
});

describe('audit_log', () => {
  it('is append-only', async () => {
    const s = await setup('CASH', 'reserved');
    await orderTransition(ctx(), s.orderId, 'cancel', s.actors.seller);
    await expect(db.auditLog.deleteMany({ where: { orderId: s.orderId } })).rejects.toThrow(
      /append-only/,
    );
    await expect(
      db.auditLog.updateMany({ where: { orderId: s.orderId }, data: { event: 'x' } }),
    ).rejects.toThrow(/append-only/);
  });

  it('requires a user for every non-system event', async () => {
    const s = await setup('CASH', 'reserved');
    await expect(
      db.auditLog.create({
        data: { orderId: s.orderId, event: 'cancel', toStatus: 'cancelled', actorType: 'buyer' },
      }),
    ).rejects.toThrow(/audit_log_actor_matches_type/);
  });
});
