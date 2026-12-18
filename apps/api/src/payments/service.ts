import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { Payment } from '../generated/prisma/client.js';
import { HttpError, badRequest, conflict, notFound } from '../lib/httpError.js';
import {
  OrderTransitionError,
  SYSTEM_ACTOR,
  type TransitionContext,
  orderTransition,
} from '../orders/stateMachine.js';
import type { OrderScheduler } from '../orders/timeouts.js';
import { PaymentStateError } from './escrowEffects.js';
import { postCapture, postRefund } from './ledger.js';
import type { PaymentProvider, PaymentResult } from './provider.js';

/** What applying a provider's result did. Every outcome is final and safe to repeat. */
export type ApplyOutcome =
  /** This delivery moved the order to paid_held. */
  | 'captured'
  /** The payment was already applied by an earlier callback or webhook. */
  | 'already_captured'
  /** The order could not take the money (expired, cancelled, already paid): refunded. */
  | 'refunded'
  /** The payment was already refunded earlier. */
  | 'already_refunded'
  | 'failed'
  /** A failure report for a payment that already succeeded or failed: ignored. */
  | 'ignored';

const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

/**
 * Payment attempts, their results, and refunds.
 *
 * The checkout callback (the buyer's browser bringing back a signed result) and
 * the provider's webhook both end in applyResult, and may arrive in any order,
 * at the same time, any number of times. Safety comes from three places:
 *  - orderTransition holds the order row lock, so exactly one delivery moves
 *    pending_payment -> paid_held; the others find the order already moved;
 *  - the payment row is re-checked under that lock (escrowEffects.ts), so a
 *    payment is captured at most once, and the database allows only one
 *    captured payment per order;
 *  - ledger lines carry unique idempotency keys per payment.
 * A delivery that loses the race re-reads the payment: if it is now captured,
 * there is nothing to do; if not, the order could not take this money and the
 * payment is refunded.
 */
export class PaymentService {
  readonly provider: PaymentProvider;
  private readonly db: Db;
  private readonly config: Config;
  private readonly scheduler: OrderScheduler;
  private readonly now: () => Date;

  constructor(deps: {
    db: Db;
    config: Config;
    provider: PaymentProvider;
    scheduler: OrderScheduler;
    now?: () => Date;
  }) {
    this.db = deps.db;
    this.config = deps.config;
    this.provider = deps.provider;
    this.scheduler = deps.scheduler;
    this.now = deps.now ?? (() => new Date());
  }

  private get ctx(): TransitionContext {
    return { db: this.db, config: this.config, now: this.now };
  }

  /**
   * Opens a payment attempt for the buyer's order, or returns the attempt this
   * Idempotency-Key already opened. A retried request (double click, network
   * retry) therefore never opens a second checkout.
   */
  async createPayment(orderId: string, buyerId: string, idempotencyKey: string) {
    const existing = await this.db.payment.findUnique({ where: { idempotencyKey } });
    if (existing)
      return { payment: await this.ownAttempt(existing, orderId, buyerId), created: false };

    const order = await this.db.order.findUnique({ where: { id: orderId } });
    // 404 for strangers and sellers alike: orders are private to their parties,
    // and only the buyer pays.
    if (!order || order.buyerId !== buyerId) throw notFound('order_not_found');
    if (order.paymentMode !== 'ESCROW' || order.status !== 'pending_payment') {
      throw conflict('order_not_payable', { status: order.status });
    }
    if (order.expiresAt && order.expiresAt <= this.now()) throw conflict('order_expired');

    const created = await this.provider.createPayment(order, idempotencyKey);
    try {
      const payment = await this.db.payment.create({
        data: {
          orderId,
          provider: this.provider.name,
          providerPaymentId: created.providerPaymentId,
          checkoutUrl: created.checkoutUrl,
          idempotencyKey,
          amountPaise: order.amountPaise,
        },
      });
      return { payment, created: true };
    } catch (e) {
      // Two requests with the same key raced past the lookup; the loser returns
      // the winner's row.
      if (!isUniqueViolation(e)) throw e;
      const winner = await this.db.payment.findUnique({ where: { idempotencyKey } });
      if (!winner) throw e;
      return { payment: await this.ownAttempt(winner, orderId, buyerId), created: false };
    }
  }

  private async ownAttempt(payment: Payment, orderId: string, buyerId: string) {
    const order = await this.db.order.findUnique({ where: { id: payment.orderId } });
    if (payment.orderId !== orderId || order?.buyerId !== buyerId) {
      throw new HttpError('idempotency_key_reused', 422);
    }
    return payment;
  }

  /** The buyer's browser brings back the signed checkout result. */
  async confirmCheckout(payload: unknown) {
    const result = this.provider.verifyCheckoutResult(payload);
    return this.applyResult(result);
  }

  /**
   * A provider webhook. The signature is checked on the raw bytes, then the
   * event is stored; its unique (provider, event id) turns a replay into a no-op.
   * An event whose earlier delivery failed half-way (stored, not processed) is
   * processed again, which is safe because applyResult is idempotent.
   */
  async handleWebhook(rawBody: Buffer, signature: string | undefined) {
    const event = this.provider.verifyWebhook(rawBody, signature);
    const payment = event.result ? await this.findPayment(event.result.providerPaymentId) : null;

    let stored;
    try {
      stored = await this.db.webhookEvent.create({
        data: {
          provider: this.provider.name,
          providerEventId: event.eventId,
          eventType: event.eventType,
          orderId: payment?.orderId ?? null,
          payload: event.payload as object,
        },
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      stored = await this.db.webhookEvent.findUniqueOrThrow({
        where: {
          webhook_events_provider_event_id_key: {
            provider: this.provider.name,
            providerEventId: event.eventId,
          },
        },
      });
      if (stored.processedAt) return { duplicate: true as const, outcome: null };
    }

    // Unknown types and unknown payments are acknowledged, so the provider
    // stops retrying something we will never act on.
    const outcome = event.result && payment ? await this.applyResult(event.result) : null;
    await this.db.webhookEvent.update({
      where: { id: stored.id },
      data: { processedAt: this.now() },
    });
    return { duplicate: false as const, outcome };
  }

  private findPayment(providerPaymentId: string) {
    return this.db.payment.findUnique({
      where: {
        provider_providerPaymentId: { provider: this.provider.name, providerPaymentId },
      },
    });
  }

  /** The one place a provider's result is applied, from callback or webhook alike. */
  async applyResult(result: PaymentResult): Promise<{ outcome: ApplyOutcome; payment: Payment }> {
    const payment = await this.findPayment(result.providerPaymentId);
    if (!payment) throw notFound('payment_not_found');
    if (result.amountPaise !== payment.amountPaise) throw badRequest('amount_mismatch');

    if (result.status === 'failed') {
      // Only an open attempt can fail; a late failure report never undoes a capture.
      const { count } = await this.db.payment.updateMany({
        where: { id: payment.id, status: 'created' },
        data: { status: 'failed', failedAt: this.now() },
      });
      return { outcome: count ? 'failed' : 'ignored', payment: await this.reload(payment) };
    }

    const settled = this.settledOutcome(payment);
    if (settled) return { outcome: settled, payment };

    try {
      const { order } = await orderTransition(
        this.ctx,
        payment.orderId,
        'payment_captured',
        SYSTEM_ACTOR,
        { paymentId: payment.id },
      );
      // After commit and best effort, like the payment timeout: the sweep
      // auto-releases anyway if this job is lost.
      try {
        await this.scheduler.schedule('auto_release', order.id, order.disputeDeadlineAt!);
      } catch (e) {
        console.error(`could not schedule auto-release for ${order.id}:`, (e as Error).message);
      }
      return { outcome: 'captured', payment: await this.reload(payment) };
    } catch (e) {
      const lostRace =
        (e instanceof OrderTransitionError && e.code === 'illegal_transition') ||
        (e instanceof PaymentStateError && e.code === 'payment_not_capturable');
      if (!lostRace) throw e;
    }

    // The order did not take this payment. Either a concurrent delivery of the
    // same result applied it a moment ago, or the order has moved on.
    const fresh = await this.reload(payment);
    const now = this.settledOutcome(fresh);
    if (now) return { outcome: now, payment: fresh };
    return { outcome: await this.refundUnapplied(fresh), payment: await this.reload(fresh) };
  }

  private settledOutcome(p: Payment): ApplyOutcome | null {
    if (p.status === 'captured') return 'already_captured';
    if (p.status === 'refund_pending' || p.status === 'refunded') return 'already_refunded';
    return null;
  }

  private reload(p: Payment) {
    return this.db.payment.findUniqueOrThrow({ where: { id: p.id } });
  }

  /**
   * Money arrived for an order that cannot take it: it expired or was cancelled
   * first, or another payment already paid it. The money is recorded as
   * captured and refunded in one transaction (both movements, so the ledger
   * shows it came in and went back), then the provider is asked to refund.
   *
   * Takes the order row lock, like orderTransition, so it cannot interleave
   * with a capture of the same payment; the status re-check makes it run once.
   */
  private async refundUnapplied(payment: Payment): Promise<ApplyOutcome> {
    const now = this.now();
    const refunded = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${payment.orderId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${payment.id}::uuid FOR UPDATE`;
      const p = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
      if (p.status !== 'created' && p.status !== 'failed') return false;
      const order = await tx.order.findUniqueOrThrow({ where: { id: p.orderId } });
      // Re-checked under the lock: if the order can still take it after all,
      // let the caller's next delivery apply it instead.
      if (order.status === 'pending_payment') return false;

      await tx.payment.update({
        where: { id: p.id },
        data: { status: 'refund_pending', capturedAt: now },
      });
      await postCapture(tx, { orderId: p.orderId, paymentId: p.id, amountPaise: p.amountPaise });
      await postRefund(tx, { orderId: p.orderId, paymentId: p.id, amountPaise: p.amountPaise });
      // Not a status change, but worth a line in the order's history.
      await tx.auditLog.create({
        data: {
          orderId: p.orderId,
          event: 'unapplied_payment_refunded',
          fromStatus: order.status,
          toStatus: order.status,
          actorType: 'system',
          metadata: { paymentId: p.id, amountPaise: p.amountPaise },
        },
      });
      return true;
    });
    if (!refunded) {
      const fresh = await this.reload(payment);
      const settled = this.settledOutcome(fresh);
      if (settled) return settled;
      throw conflict('payment_retry');
    }
    await this.processRefunds({ orderId: payment.orderId });
    return 'refunded';
  }

  /**
   * Asks the provider to refund every payment in refund_pending (optionally for
   * one order). Called right after a transition that refunds, and from the
   * periodic sweep, which retries any the provider refused or that a crash left
   * behind. The provider refund is idempotent per payment, and the conditional
   * update means two runners cannot both mark it refunded.
   */
  async processRefunds(filter: { orderId?: string } = {}) {
    const pending = await this.db.payment.findMany({
      where: { status: 'refund_pending', ...filter },
      take: 100,
    });
    let refunded = 0;
    for (const p of pending) {
      try {
        const { providerRefundId } = await this.provider.refund(p.providerPaymentId, p.amountPaise);
        const { count } = await this.db.payment.updateMany({
          where: { id: p.id, status: 'refund_pending' },
          data: { status: 'refunded', refundedAt: this.now(), providerRefundId },
        });
        refunded += count;
      } catch (e) {
        console.error(`refund of payment ${p.id} failed, will retry:`, (e as Error).message);
      }
    }
    return { pending: pending.length, refunded };
  }
}
