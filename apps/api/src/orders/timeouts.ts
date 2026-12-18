import type { Order } from '../generated/prisma/client.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import {
  type OrderEvent,
  OrderTransitionError,
  SYSTEM_ACTOR,
  type TransitionContext,
  orderTransition,
} from './stateMachine.js';

// Timeout handling, independent of the queue that triggers it. BullMQ (queue.ts)
// calls these; tests call them directly.

export const TIMEOUT_KINDS = ['payment_timeout', 'no_show'] as const;
export type TimeoutKind = (typeof TIMEOUT_KINDS)[number] & OrderEvent;

/** The only status each timeout applies to. */
const APPLIES_TO: Record<TimeoutKind, OrderStatus> = {
  payment_timeout: 'pending_payment',
  no_show: 'reserved',
};

/** Schedules a timeout to run at `runAt`. Implemented by BullMQ in production. */
export interface OrderScheduler {
  schedule(kind: TimeoutKind, orderId: string, runAt: Date): Promise<void>;
}

/** Schedules nothing and records what it was asked to; for tests. */
export class RecordingOrderScheduler implements OrderScheduler {
  readonly scheduled: { kind: TimeoutKind; orderId: string; runAt: Date }[] = [];
  async schedule(kind: TimeoutKind, orderId: string, runAt: Date) {
    this.scheduled.push({ kind, orderId, runAt });
  }
}

export function timeoutFor(order: Pick<Order, 'paymentMode'>): TimeoutKind {
  return order.paymentMode === 'CASH' ? 'no_show' : 'payment_timeout';
}

export type TimeoutOutcome = 'applied' | 'skipped';

/**
 * Runs one timeout. Idempotent: jobs are retried, duplicated and delivered late,
 * so it first re-reads the order and does nothing if it has moved on (paid,
 * cancelled, already expired) or is not due yet. orderTransition re-checks the
 * same thing under the row lock, which covers an event landing between the read
 * and the write; that race also ends as `skipped`.
 */
export async function runTimeout(
  ctx: TransitionContext,
  kind: TimeoutKind,
  orderId: string,
): Promise<TimeoutOutcome> {
  const now = (ctx.now ?? (() => new Date()))();
  const order = await ctx.db.order.findUnique({ where: { id: orderId } });
  if (!order || order.status !== APPLIES_TO[kind]) return 'skipped';
  if (!order.expiresAt || order.expiresAt > now) return 'skipped';

  try {
    await orderTransition({ ...ctx, now: () => now }, orderId, kind, SYSTEM_ACTOR);
    return 'applied';
  } catch (e) {
    if (
      e instanceof OrderTransitionError &&
      ['illegal_transition', 'not_due', 'order_not_found'].includes(e.code)
    ) {
      return 'skipped';
    }
    throw e;
  }
}

/**
 * Safety net for lost or never-scheduled jobs (Redis down when the order was
 * created, Redis flushed): finds overdue orders and times them out. Runs on a
 * repeating schedule; harmless alongside the per-order jobs because both go
 * through the same idempotent runTimeout.
 */
export async function sweepOverdueOrders(ctx: TransitionContext, batchSize = 100) {
  const now = (ctx.now ?? (() => new Date()))();
  const overdue = await ctx.db.order.findMany({
    where: {
      OR: [
        { paymentMode: 'ESCROW', status: 'pending_payment' },
        { paymentMode: 'CASH', status: 'reserved' },
      ],
      expiresAt: { lte: now },
    },
    select: { id: true, paymentMode: true },
    orderBy: { expiresAt: 'asc' },
    take: batchSize,
  });
  let applied = 0;
  for (const o of overdue) {
    if ((await runTimeout({ ...ctx, now: () => now }, timeoutFor(o), o.id)) === 'applied') {
      applied++;
    }
  }
  return { checked: overdue.length, applied };
}
