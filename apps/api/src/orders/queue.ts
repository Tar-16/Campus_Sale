import { type ConnectionOptions, Queue, Worker } from 'bullmq';
import type { TransitionContext } from './stateMachine.js';
import { sweepsPaused } from './sweepPause.js';
import {
  type OrderScheduler,
  TIMEOUT_KINDS,
  type TimeoutKind,
  runTimeout,
  sweepOverdueOrders,
} from './timeouts.js';

// BullMQ wiring for order timeouts (payment timeout, cash no-show, escrow
// auto-release). All decisions live in timeouts.ts; this file
// only moves jobs between Redis and those functions.

export const ORDER_QUEUE = 'order-timeouts';
const SWEEP_JOB = 'sweep';

interface TimeoutJobData {
  orderId: string;
}

export class BullOrderScheduler implements OrderScheduler {
  constructor(private readonly queue: Queue) {}

  async schedule(kind: TimeoutKind, orderId: string, runAt: Date) {
    await this.queue.add(kind, { orderId } satisfies TimeoutJobData, {
      // One job per order and kind: scheduling twice is a no-op. BullMQ
      // forbids ':' in custom ids.
      jobId: `${kind}-${orderId}`,
      delay: Math.max(0, runAt.getTime() - Date.now()),
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: true,
      removeOnFail: 1_000,
    });
  }
}

/** One turn of the repeating sweep, skipped while demo:reset rebuilds the database. */
export async function runSweep(ctx: TransitionContext, extraSweep?: () => Promise<unknown>) {
  if (await sweepsPaused(ctx.db)) return 'paused';
  const orders = await sweepOverdueOrders(ctx);
  // Its own failure must not fail (and so retry) the order sweep above.
  const extra = await extraSweep?.().catch((e: Error) => {
    console.error('extra sweep failed:', e.message);
    return { error: e.message };
  });
  return { orders, extra };
}

/**
 * Starts the queue, its worker and the repeating sweep. Returns a function that
 * closes all of them, for graceful shutdown.
 *
 * `connection` must allow blocking commands without a retry cap
 * (maxRetriesPerRequest: null), which is why it is separate from the rate
 * limiter's fail-fast Redis client.
 */
export async function startOrderJobs(
  ctx: TransitionContext,
  connection: ConnectionOptions,
  /** Runs with every sweep, e.g. retrying provider refunds that failed. */
  extraSweep?: () => Promise<unknown>,
) {
  const queue = new Queue(ORDER_QUEUE, { connection });
  const worker = new Worker<TimeoutJobData>(
    ORDER_QUEUE,
    async (job) => {
      if (job.name === SWEEP_JOB) return runSweep(ctx, extraSweep);
      if ((TIMEOUT_KINDS as readonly string[]).includes(job.name)) {
        return runTimeout(ctx, job.name as TimeoutKind, job.data.orderId);
      }
      throw new Error(`unknown order job: ${job.name}`);
    },
    { connection },
  );
  worker.on('failed', (job, err) =>
    console.error(`order job ${job?.name} ${job?.id} failed:`, err.message),
  );

  await queue.upsertJobScheduler(
    'order-sweep',
    { every: ctx.config.orders.sweepIntervalSeconds * 1_000 },
    { name: SWEEP_JOB, data: {} as TimeoutJobData },
  );

  return {
    scheduler: new BullOrderScheduler(queue),
    close: async () => {
      await worker.close();
      await queue.close();
    },
  };
}
