-- =============================================================================
-- Hand-written invariants: constraints Prisma cannot express in schema.prisma.
-- Referenced from schema.prisma as "[raw SQL]".
--
-- The init migration (20260101000000_init) contains ONLY what Prisma generates
-- from schema.prisma. All hand-written SQL lives here, in a later migration, so
-- regenerating init can never silently drop it. Add future hand-written SQL as
-- a NEW, later migration rather than editing this one once it has been applied.
-- =============================================================================

-- Money is integer paise and always positive.
ALTER TABLE "listings"       ADD CONSTRAINT "listings_price_paise_positive" CHECK ("price_paise" > 0);
ALTER TABLE "orders"         ADD CONSTRAINT "orders_amount_paise_positive"  CHECK ("amount_paise" > 0);
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_amount_paise_positive"  CHECK ("amount_paise" > 0);

-- Emails are stored lowercase so the UNIQUE index on email is case-insensitive
-- in practice. Application code must lowercase before insert.
ALTER TABLE "users" ADD CONSTRAINT "users_email_lowercase" CHECK ("email" = lower("email"));

-- A listing may only enable cash orders once the seller accepted the disclaimer.
ALTER TABLE "listings" ADD CONSTRAINT "listings_cash_requires_disclaimer"
  CHECK (NOT "cash_enabled" OR "cash_disclaimer_accepted_at" IS NOT NULL);

-- A user cannot buy their own listing.
ALTER TABLE "orders" ADD CONSTRAINT "orders_buyer_not_seller" CHECK ("buyer_id" <> "seller_id");

-- At most ONE active (non-terminal) order per listing. Terminal states
-- (completed, refunded, expired, cancelled, no_show) are excluded so the listing
-- can be re-ordered after a cancellation/expiry/refund.
CREATE UNIQUE INDEX "orders_one_active_order_per_listing"
  ON "orders" ("listing_id")
  WHERE "status" IN ('pending_payment', 'paid_held', 'disputed', 'reserved');

-- payment_mode <-> status compatibility (docs/order-state-machine.md).
-- CASH has no escrow states and no disputes; ESCROW has no reserved/no_show.
-- ELSE false: an unknown payment_mode (e.g. a value added to the enum later
-- without updating this CHECK) is rejected instead of evaluating to NULL,
-- which a CHECK would treat as passing.
ALTER TABLE "orders" ADD CONSTRAINT "orders_status_matches_payment_mode" CHECK (
  CASE "payment_mode"
    WHEN 'ESCROW' THEN "status" IN ('pending_payment','paid_held','disputed','completed','refunded','expired','cancelled')
    WHEN 'CASH'   THEN "status" IN ('reserved','completed','cancelled','no_show')
    ELSE false
  END
);

-- Cash orders must have both disclaimer acceptances (with timestamp) before
-- they can be in any state past creation (reserved, completed, no_show).
-- 'cancelled' is allowed without them (cancel before accepting).
ALTER TABLE "orders" ADD CONSTRAINT "orders_cash_disclaimer_before_reserved" CHECK (
  "payment_mode" <> 'CASH'
  OR "status" = 'cancelled'
  OR ("buyer_disclaimer_accepted_at" IS NOT NULL AND "seller_disclaimer_accepted_at" IS NOT NULL)
);

-- ledger_entries is APPEND-ONLY: reject UPDATE, DELETE and TRUNCATE.
CREATE FUNCTION "ledger_entries_reject_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only: % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER "ledger_entries_no_update_delete"
  BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "ledger_entries_reject_mutation"();

CREATE TRIGGER "ledger_entries_no_truncate"
  BEFORE TRUNCATE ON "ledger_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "ledger_entries_reject_mutation"();
