-- =============================================================================
-- Hand-written invariants for the Payments + Escrow phase. Referenced from
-- schema.prisma as "[raw SQL]". The Prisma-generated part is
-- 20260111000000_payments.
-- =============================================================================

-- Money is integer paise and always positive.
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_paise_positive" CHECK ("amount_paise" > 0);

-- A payment that reached the provider's "money taken" state remembers when.
ALTER TABLE "payments" ADD CONSTRAINT "payments_captured_at_set" CHECK (
  "status" NOT IN ('captured', 'refund_pending', 'refunded') OR "captured_at" IS NOT NULL
);
ALTER TABLE "payments" ADD CONSTRAINT "payments_refund_recorded" CHECK (
  "status" <> 'refunded' OR ("refunded_at" IS NOT NULL AND "provider_refund_id" IS NOT NULL)
);

-- At most ONE payment is ever applied to an order. A second capture for the
-- same order (two checkouts paid, or a payment after expiry) cannot be stored
-- as captured; the application refunds it instead.
CREATE UNIQUE INDEX "payments_one_captured_per_order"
  ON "payments" ("order_id")
  WHERE "status" = 'captured';

ALTER TABLE "handover_codes" ADD CONSTRAINT "handover_codes_attempts_nonnegative"
  CHECK ("attempts" >= 0);

-- Double entry: within one group_id the debits equal the credits, and every line
-- belongs to the same order.
--
-- A CONSTRAINT TRIGGER that is DEFERRABLE INITIALLY DEFERRED runs at COMMIT,
-- not after each row, so a movement's lines can be inserted one at a time
-- inside a transaction. If the group does not balance by the time the
-- transaction commits, the COMMIT fails and nothing is written. An INSERT
-- outside an explicit transaction commits at once, so a lone unbalanced line is
-- rejected immediately.
CREATE FUNCTION "ledger_entries_check_group_balanced"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  imbalance bigint;
  order_count integer;
BEGIN
  SELECT
    COALESCE(SUM(CASE "direction" WHEN 'DEBIT' THEN "amount_paise" ELSE -"amount_paise" END), 0),
    COUNT(DISTINCT "order_id")
  INTO imbalance, order_count
  FROM "ledger_entries"
  WHERE "group_id" = NEW."group_id";

  IF imbalance <> 0 THEN
    RAISE EXCEPTION 'ledger group % is unbalanced: debits - credits = % paise', NEW."group_id", imbalance
      USING ERRCODE = 'check_violation';
  END IF;
  IF order_count <> 1 THEN
    RAISE EXCEPTION 'ledger group % spans % orders', NEW."group_id", order_count
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ledger_entries_group_balanced"
  AFTER INSERT ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ledger_entries_check_group_balanced"();
