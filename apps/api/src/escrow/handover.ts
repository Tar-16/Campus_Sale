import { generateOtpCode, hmac, safeEqualHex } from '../auth/crypto.js';
import { HttpError, conflict, notFound } from '../lib/httpError.js';
import { type Actor, type TransitionContext, orderTransition } from '../orders/stateMachine.js';

// The 6-digit handover code. The buyer shows it once they have the item; the
// seller enters it; a match completes the order and releases the escrow.
//
// The code is stored only as an HMAC, so it cannot be shown again: asking for
// the code issues a fresh one and invalidates the last. Only the buyer can issue
// one, so the seller's attempt limit cannot be reset by the seller.

const hashCode = (secret: string, orderId: string, code: string) =>
  hmac(secret, 'handover', `${orderId}:${code}`);

/** Issues a new code for the buyer of a paid_held order. Returns the plain code, once. */
export async function issueHandoverCode(ctx: TransitionContext, orderId: string, buyerId: string) {
  const now = (ctx.now ?? (() => new Date()))();
  const order = await ctx.db.order.findUnique({ where: { id: orderId } });
  if (!order || (order.buyerId !== buyerId && order.sellerId !== buyerId)) {
    throw notFound('order_not_found');
  }
  if (order.buyerId !== buyerId) throw new HttpError('only_buyer_has_code', 403);
  if (order.paymentMode !== 'ESCROW' || order.status !== 'paid_held') {
    throw conflict('handover_not_open', { status: order.status });
  }
  const code = generateOtpCode();
  const codeHash = hashCode(ctx.config.hashSecret, orderId, code);
  await ctx.db.handoverCode.upsert({
    where: { orderId },
    create: { orderId, codeHash, issuedAt: now },
    update: { codeHash, attempts: 0, issuedAt: now, consumedAt: null },
  });
  return { code, maxAttempts: ctx.config.escrow.handoverMaxAttempts };
}

/**
 * The seller enters the buyer's code. A wrong code costs an attempt, and that
 * count is committed before the error is returned (a rollback would hand out
 * unlimited guesses). The row lock serialises concurrent guesses, so the limit
 * holds even for parallel requests. A match goes through orderTransition with
 * the code as proof; the transition's effects release the escrow.
 */
export async function submitHandoverCode(
  ctx: TransitionContext,
  orderId: string,
  seller: Extract<Actor, { type: 'user' }>,
  code: string,
) {
  const max = ctx.config.escrow.handoverMaxAttempts;
  const check = await ctx.db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order || (order.sellerId !== seller.userId && order.buyerId !== seller.userId)) {
      throw notFound('order_not_found');
    }
    // Checked before touching the counter, so nobody else can burn the seller's attempts.
    if (order.sellerId !== seller.userId) throw new HttpError('only_seller_enters_code', 403);
    if (order.status !== 'paid_held') throw conflict('handover_not_open', { status: order.status });

    await tx.$queryRaw`SELECT "order_id" FROM "handover_codes" WHERE "order_id" = ${orderId}::uuid FOR UPDATE`;
    const row = await tx.handoverCode.findUnique({ where: { orderId } });
    if (!row || row.consumedAt) throw conflict('handover_code_not_issued');
    if (row.attempts >= max) return { ok: false as const, attemptsLeft: 0 };

    if (safeEqualHex(row.codeHash, hashCode(ctx.config.hashSecret, orderId, code))) {
      return { ok: true as const };
    }
    const { attempts } = await tx.handoverCode.update({
      where: { orderId },
      data: { attempts: { increment: 1 } },
    });
    return { ok: false as const, attemptsLeft: max - attempts, wrong: true };
  });

  if (!check.ok) {
    if (check.attemptsLeft === 0 && !('wrong' in check)) {
      throw new HttpError('handover_locked', 423);
    }
    throw new HttpError('wrong_handover_code', 400, { attemptsLeft: check.attemptsLeft });
  }
  return orderTransition(ctx, orderId, 'confirm_handover', seller, { handoverCodeVerified: true });
}
