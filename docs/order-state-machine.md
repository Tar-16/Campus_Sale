# Order state machine

Any transition not listed here is illegal and must be rejected.
Terminal states: completed, refunded, expired, cancelled, no_show.

## Escrow path (payment_mode = ESCROW)

| From | Event | To |
|---|---|---|
| pending_payment | payment captured (checkout callback or webhook, signature verified) | paid_held |
| pending_payment | timeout or buyer cancels | expired / cancelled |
| paid_held | seller enters the buyer's 6-digit handover code | completed (funds released) |
| paid_held | buyer or seller cancels before meetup | refunded |
| paid_held | buyer raises dispute within the window | disputed |
| paid_held | no dispute after N days | completed (auto-release) |
| disputed | admin decides | refunded or completed |

Notes:
- A failed payment attempt leaves the order in pending_payment so the buyer can retry until the timeout.
- A payment that arrives when the order cannot take it (expired, cancelled, or already paid by
  another attempt) is never applied: it is recorded and refunded through the provider.
- Handover: the buyer showing the code is their confirmation, the seller entering it is theirs,
  so it is one event by the seller. The code is stored hashed; wrong entries are limited
  (`HANDOVER_MAX_ATTEMPTS`), after which the buyer must show a new code.
- Every escrow status change writes its ledger movement in the same transaction: capture on
  paid_held, release (minus the platform fee) on completed, refund on refunded.
  See [ADR 0002](adr/0002-payments-and-escrow.md).
- Order creation reserves the listing; expired, cancelled and refunded release it back.
- Dispute window (N days) is a config value, not hardcoded.

## Cash path (payment_mode = CASH)

| From | Event | To |
|---|---|---|
| reserved | both sides confirm the meetup happened | completed |
| reserved | either side cancels | cancelled |
| reserved | no-show or reservation timeout | no_show |

Notes:
- No disputed state: the platform does not mediate cash orders.
- The disclaimer acceptance (buyer and seller, with timestamp) is stored on the order before it moves to reserved.
