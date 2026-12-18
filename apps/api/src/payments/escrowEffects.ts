import type { Config } from '../config.js';
import type { Order, Prisma } from '../generated/prisma/client.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import { HttpError } from '../lib/httpError.js';
import { postCapture, postRefund, postRelease } from './ledger.js';

// What a status change means for the money, applied by orderTransition inside
// the SAME transaction and under the same order row lock as the status write.
// So an escrow order is paid_held exactly when its capture is in the ledger,
// completed exactly when the release is, refunded exactly when the refund is:
// the two can never disagree, whichever path (buyer, seller, admin, job)
// triggered the change.
//
// The provider refund itself is an external call and cannot be inside a
// database transaction. The transaction marks the payment refund_pending; the
// PaymentService calls provider.refund() after commit and retries from the
// sweep if that fails (see service.ts).

type Tx = Prisma.TransactionClient;

export interface EscrowEffectInput {
  order: Order;
  event: string;
  to: OrderStatus;
  now: Date;
  config: Config;
  paymentId?: string;
}

export class PaymentStateError extends HttpError {}

/** Returns facts worth recording on the audit row. */
export async function applyEscrowEffects(
  tx: Tx,
  { order, event, to, now, config, paymentId }: EscrowEffectInput,
): Promise<Record<string, unknown>> {
  if (order.paymentMode !== 'ESCROW') return {};

  if (event === 'payment_captured') {
    if (!paymentId) throw new PaymentStateError('payment_required', 409);
    // Row lock, so two deliveries of the same result serialise here too.
    await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${paymentId}::uuid FOR UPDATE`;
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.orderId !== order.id) {
      throw new PaymentStateError('payment_not_found', 404);
    }
    if (payment.status !== 'created' && payment.status !== 'failed') {
      throw new PaymentStateError('payment_not_capturable', 409, { status: payment.status });
    }
    if (payment.amountPaise !== order.amountPaise) {
      throw new PaymentStateError('amount_mismatch', 400);
    }
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: 'captured', capturedAt: now },
    });
    await postCapture(tx, { orderId: order.id, paymentId, amountPaise: payment.amountPaise });
    return { paymentId, amountPaise: payment.amountPaise };
  }

  if (to !== 'completed' && to !== 'refunded') return {};

  const captured = await tx.payment.findFirst({
    where: { orderId: order.id, status: 'captured' },
  });
  // paid_held and disputed are only reachable through a capture, so this is a
  // broken invariant, not a user error: refuse rather than invent money.
  if (!captured) throw new PaymentStateError('no_captured_payment', 409);

  if (to === 'completed') {
    await postRelease(tx, {
      orderId: order.id,
      amountPaise: captured.amountPaise,
      feeBps: config.payments.platformFeeBps,
    });
    await tx.handoverCode.updateMany({
      where: { orderId: order.id, consumedAt: null },
      data: { consumedAt: now },
    });
    return { paymentId: captured.id, releasedPaise: captured.amountPaise };
  }

  await tx.payment.update({ where: { id: captured.id }, data: { status: 'refund_pending' } });
  await postRefund(tx, {
    orderId: order.id,
    paymentId: captured.id,
    amountPaise: captured.amountPaise,
  });
  return { paymentId: captured.id, refundedPaise: captured.amountPaise };
}
