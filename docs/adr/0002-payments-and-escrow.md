# ADR 0002: Payments and escrow

Status: accepted

## Context

Escrow orders hold the buyer's money until the item has changed hands. The
one-day build cannot use a real payment provider (Razorpay needs an account,
test keys and a public URL for webhooks; see [DEFERRED.md](../DEFERRED.md)), but
the code that decides when money is held, released or refunded must be the code
that will run with Razorpay later. Money bugs are the expensive kind, so the
design favours rules the database enforces over rules the application promises.

## Decision

### 1. A `PaymentProvider` interface, chosen by config

`apps/api/src/payments/provider.ts` defines four operations and nothing else:

| Method | Purpose |
|---|---|
| `createPayment(order, idempotencyKey)` | open an attempt; same key, same attempt |
| `verifyCheckoutResult(payload)` | check the signed result the browser brings back |
| `verifyWebhook(rawBody, signature)` | check a webhook against the exact bytes received |
| `refund(paymentId, amount)` | return a captured payment; idempotent per payment |

`createPaymentProvider(config)` returns the implementation named by
`PAYMENT_PROVIDER`. The rest of the system sees only the normalised
`PaymentResult` (`providerPaymentId`, `captured | failed`, `amountPaise`) and
`VerifiedWebhook` (`eventId`, `eventType`, result). The order state machine, the
ledger, webhook dedupe and refunds do not know which provider is behind them.

Why: the provider is the part most likely to change (mock today, Razorpay next,
possibly another later) and the part we can least test end to end. Keeping it
behind a narrow seam means the escrow rules are tested once, against the mock,
and stay valid for any provider that honours the four contracts.

The mock comes in two halves, so the adapter is realistic:

- `MockPaymentProvider` is the adapter, the class Razorpay replaces. It signs
  nothing and trusts nothing: it verifies HMAC-SHA256 signatures
  (`MOCK_WEBHOOK_SECRET`) on checkout results and on raw webhook bodies, in
  constant time, exactly as the Razorpay adapter will.
- `MockGateway` plays the provider's side: its "hosted checkout" page signs the
  result for the browser and sends a signed webhook to `/webhooks/payments`
  over HTTP, immediately and again `MOCK_WEBHOOK_RETRY_SECONDS` later, so
  retries and the callback/webhook race happen in development, not only in
  tests. It is mounted only when `PAYMENT_PROVIDER=mock`.

### 2. One idempotent path for every payment result

The checkout callback and the webhook both end in `PaymentService.applyResult`.
They can arrive in any order, at the same time, any number of times:

- `orderTransition` holds the order row lock (`SELECT ... FOR UPDATE`), so
  exactly one delivery moves `pending_payment -> paid_held`.
- Inside that transaction the payment row is locked and re-checked; a payment
  is captured only from `created` or `failed`, and a partial unique index
  allows one `captured` payment per order.
- Webhooks are stored in `webhook_events` first; the unique
  `(provider, provider_event_id)` makes a replay a no-op. An event stored but
  not processed (a crash half-way) is processed again, which is safe because
  `applyResult` is idempotent.
- A delivery that loses the race re-reads the payment. Captured: nothing to do.
  Not captured: the order could not take this money (it expired, was cancelled,
  or another attempt paid it), so the payment is recorded as captured and
  refunded in one transaction and `provider.refund()` is called. Money is never
  silently dropped and never applied to an order that has moved on.

A failed payment changes only the payment row; the order stays
`pending_payment` until the buyer pays with a new attempt or the timeout fires.

### 3. The ledger is the source of truth for money

Every money movement is a balanced group of rows in `ledger_entries`
(append-only since the schema phase):

| Movement | Debit | Credit |
|---|---|---|
| capture (`PAYMENT_CAPTURED`) | BUYER | ESCROW_HELD |
| release (`RELEASE_TO_SELLER`, `PLATFORM_FEE`) | ESCROW_HELD | SELLER_PAYABLE, PLATFORM_REVENUE |
| refund (`REFUND_TO_BUYER`) | ESCROW_HELD | BUYER |

- **Balances are derived, never stored.** A seller's released money, what is
  held for them and the fees taken are sums over these rows
  (`ledger.ts: sellerEarnings`). There is no balance column to drift from the
  history, and every figure can be explained line by line.
- **The database enforces double entry.** A `DEFERRABLE INITIALLY DEFERRED`
  constraint trigger checks at COMMIT that each `group_id` balances and belongs
  to one order. Lines can be written one by one inside a transaction, but an
  unbalanced movement can never be committed, whatever the application does.
- **Money moves with the status, in the same transaction.** `orderTransition`
  calls `applyEscrowEffects` under the order row lock: `paid_held` is written
  with its capture, `completed` with its release, `refunded` with its refund.
  The order and the ledger cannot disagree, whichever path (buyer, seller,
  admin, timeout job) caused the change.
- **External calls happen after commit.** A provider refund cannot be inside a
  database transaction. The transaction marks the payment `refund_pending`; the
  service calls `provider.refund()` straight after, and the periodic sweep
  retries any the provider refused. The ledger records what we owe; the payment
  row records whether the provider has confirmed it.
- Payouts are simulated: money credited to `SELLER_PAYABLE` counts as paid out.
  Real payouts (Razorpay Route) are deferred.

### 4. Handover and release

The buyer's confirmation is a 6-digit code they give the seller once they have
the item; the seller's confirmation is entering it. `confirm_handover` is now a
single seller event that `orderTransition` refuses without
`handoverCodeVerified`, which only `escrow/handover.ts` passes, so the generic
`POST /orders/:id/events` cannot complete an escrow order. The code is stored as
an HMAC over the order id and the code, cannot be shown again, and is re-issued
on request (invalidating the last). Wrong entries are counted under a row lock
and committed before the error is returned; at `HANDOVER_MAX_ATTEMPTS` the code
locks until the buyer issues a new one.

If the buyer raises no dispute within `DISPUTE_WINDOW_DAYS`, an `auto_release`
BullMQ job completes the order, with the same idempotent `runTimeout` and the
same periodic sweep as the order timeouts. Admins resolve disputes as
`admin_refund` or `admin_release`, through `orderTransition`, with their note
on the audit row.

## How Razorpay plugs in

1. Add `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` to
   `config.ts`.
2. Write `RazorpayProvider implements PaymentProvider`:
   - `createPayment` creates a Razorpay order (amount in paise, `receipt` = the
     idempotency key) and returns its id as `providerPaymentId`;
   - `verifyCheckoutResult` checks `razorpay_signature` =
     HMAC-SHA256(`order_id|payment_id`, key secret);
   - `verifyWebhook` checks `X-Razorpay-Signature` over the raw body with the
     webhook secret and maps `payment.captured` / `payment.failed`;
   - `refund` calls the refunds API.
3. Add one `case 'razorpay'` to `createPaymentProvider`.
4. On the web app, open Razorpay Checkout instead of navigating to the mock page,
   and post its handler response to `POST /payments/checkout-result`.

The order state machine, the ledger, webhook dedupe, refunds and their tests
should not change. If they have to, the interface leaked and should be fixed
rather than worked around.

## Consequences

- A second payment for the same order is possible (two tabs) and is refunded
  automatically; the buyer sees the refund rather than a blocked checkout.
- A buyer who loses the handover code must issue a new one; the old one stops
  working, which is the point.
- The trigger costs one indexed `SUM` per inserted ledger row at commit, which
  is negligible at this scale.
- Refunds are "owed" in the ledger before the provider confirms them; reports
  that need "confirmed by provider" read the payment status.
