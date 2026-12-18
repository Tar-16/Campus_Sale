import type { Db } from '../db.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { LedgerAccount, LedgerDirection, LedgerEntryType } from '../generated/prisma/enums.js';

// Double-entry ledger, in paise. The ledger is the source of truth for money:
// a seller's balance and what is held in escrow are always sums over these rows,
// never a column someone updates.
//
// Convention: in each movement the account the money leaves is DEBITED and the
// account it arrives in is CREDITED, so for every group debits = credits. The
// database enforces that at COMMIT (20260112000000_payments_invariants), and
// postMovement checks it first so a bug fails with a clear message.
//
//   capture : BUYER  -> ESCROW_HELD                      (PAYMENT_CAPTURED)
//   release : ESCROW_HELD -> SELLER_PAYABLE              (RELEASE_TO_SELLER)
//                         -> PLATFORM_REVENUE (the fee)  (PLATFORM_FEE)
//   refund  : ESCROW_HELD -> BUYER                       (REFUND_TO_BUYER)

type Tx = Prisma.TransactionClient;

interface Line {
  account: LedgerAccount;
  direction: LedgerDirection;
  amountPaise: number;
  entryType: LedgerEntryType;
}

/**
 * Writes one balanced movement. `key` names the movement; each line's
 * idempotency key is derived from it, so posting the same movement twice fails
 * on the unique index instead of moving the money twice.
 */
export async function postMovement(tx: Tx, orderId: string, key: string, lines: Line[]) {
  const live = lines.filter((l) => l.amountPaise > 0);
  const sum = (d: LedgerDirection) =>
    live.filter((l) => l.direction === d).reduce((s, l) => s + l.amountPaise, 0);
  if (sum('DEBIT') !== sum('CREDIT') || live.length < 2) {
    throw new Error(`ledger movement ${key} does not balance`);
  }
  const groupId = crypto.randomUUID();
  await tx.ledgerEntry.createMany({
    data: live.map((l) => ({
      orderId,
      groupId,
      entryType: l.entryType,
      account: l.account,
      direction: l.direction,
      amountPaise: l.amountPaise,
      idempotencyKey: `${key}:${l.account}:${l.direction}`,
    })),
  });
  return groupId;
}

export function postCapture(
  tx: Tx,
  p: { orderId: string; paymentId: string; amountPaise: number },
) {
  const t = 'PAYMENT_CAPTURED' as const;
  return postMovement(tx, p.orderId, `payment:${p.paymentId}:capture`, [
    { account: 'BUYER', direction: 'DEBIT', amountPaise: p.amountPaise, entryType: t },
    { account: 'ESCROW_HELD', direction: 'CREDIT', amountPaise: p.amountPaise, entryType: t },
  ]);
}

export function postRefund(tx: Tx, p: { orderId: string; paymentId: string; amountPaise: number }) {
  const t = 'REFUND_TO_BUYER' as const;
  return postMovement(tx, p.orderId, `payment:${p.paymentId}:refund`, [
    { account: 'ESCROW_HELD', direction: 'DEBIT', amountPaise: p.amountPaise, entryType: t },
    { account: 'BUYER', direction: 'CREDIT', amountPaise: p.amountPaise, entryType: t },
  ]);
}

/** The fee on `amountPaise` at `bps` basis points, rounded down to whole paise. */
export const platformFee = (amountPaise: number, bps: number) =>
  Math.floor((amountPaise * bps) / 10_000);

export function postRelease(tx: Tx, p: { orderId: string; amountPaise: number; feeBps: number }) {
  const fee = platformFee(p.amountPaise, p.feeBps);
  return postMovement(tx, p.orderId, `order:${p.orderId}:release`, [
    {
      account: 'ESCROW_HELD',
      direction: 'DEBIT',
      amountPaise: p.amountPaise,
      entryType: 'RELEASE_TO_SELLER',
    },
    {
      account: 'SELLER_PAYABLE',
      direction: 'CREDIT',
      amountPaise: p.amountPaise - fee,
      entryType: 'RELEASE_TO_SELLER',
    },
    {
      account: 'PLATFORM_REVENUE',
      direction: 'CREDIT',
      amountPaise: fee,
      entryType: 'PLATFORM_FEE',
    },
  ]);
}

/** Credits minus debits on `account`, over the ledger rows matching `where`. */
export async function balance(
  db: Db | Tx,
  account: LedgerAccount,
  where: Prisma.LedgerEntryWhereInput,
): Promise<number> {
  const rows = await db.ledgerEntry.groupBy({
    by: ['direction'],
    where: { ...where, account },
    _sum: { amountPaise: true },
  });
  const total = (d: LedgerDirection) => rows.find((r) => r.direction === d)?._sum.amountPaise ?? 0;
  return total('CREDIT') - total('DEBIT');
}

/**
 * A seller's money, all derived from the ledger:
 *  - releasedPaise: released to them (net of fees); payouts are simulated, so
 *    this is what they have been paid.
 *  - heldPaise: captured on their orders and still in escrow.
 *  - feesPaise: platform fees taken on their orders.
 */
export async function sellerEarnings(db: Db, sellerId: string) {
  const mine = { order: { sellerId } };
  const [releasedPaise, heldPaise, feesPaise] = await Promise.all([
    balance(db, 'SELLER_PAYABLE', mine),
    balance(db, 'ESCROW_HELD', mine),
    balance(db, 'PLATFORM_REVENUE', mine),
  ]);
  return { releasedPaise, heldPaise, feesPaise };
}
