-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('pending_payment', 'paid_held', 'disputed', 'reserved', 'completed', 'refunded', 'expired', 'cancelled', 'no_show');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('ESCROW', 'CASH');

-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('ACTIVE', 'RESERVED', 'SOLD', 'REMOVED');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('STUDENT', 'ADMIN');

-- CreateEnum
CREATE TYPE "LedgerAccount" AS ENUM ('BUYER', 'ESCROW_HELD', 'SELLER_PAYABLE', 'PLATFORM_REVENUE');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('PAYMENT_CAPTURED', 'RELEASE_TO_SELLER', 'PLATFORM_FEE', 'REFUND_TO_BUYER', 'ADJUSTMENT');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'STUDENT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listings" (
    "id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "status" "ListingStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "status" "OrderStatus" NOT NULL,
    "payment_mode" "PaymentMode" NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "buyer_disclaimer_accepted_at" TIMESTAMPTZ(3),
    "seller_disclaimer_accepted_at" TIMESTAMPTZ(3),
    "buyer_confirmed_at" TIMESTAMPTZ(3),
    "seller_confirmed_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "dispute_deadline_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "order_id" UUID,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "entry_type" "LedgerEntryType" NOT NULL,
    "account" "LedgerAccount" NOT NULL,
    "direction" "LedgerDirection" NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "reverses_entry_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "listings_seller_id_idx" ON "listings"("seller_id");

-- CreateIndex
CREATE INDEX "listings_status_idx" ON "listings"("status");

-- CreateIndex
CREATE INDEX "orders_listing_id_idx" ON "orders"("listing_id");

-- CreateIndex
CREATE INDEX "orders_buyer_id_idx" ON "orders"("buyer_id");

-- CreateIndex
CREATE INDEX "orders_seller_id_idx" ON "orders"("seller_id");

-- CreateIndex
CREATE INDEX "orders_status_expires_at_idx" ON "orders"("status", "expires_at");

-- CreateIndex
CREATE INDEX "webhook_events_order_id_idx" ON "webhook_events"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_provider_event_id_key" ON "webhook_events"("provider", "provider_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_idempotency_key_key" ON "ledger_entries"("idempotency_key");

-- CreateIndex
CREATE INDEX "ledger_entries_order_id_idx" ON "ledger_entries"("order_id");

-- CreateIndex
CREATE INDEX "ledger_entries_group_id_idx" ON "ledger_entries"("group_id");

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_reverses_entry_id_fkey" FOREIGN KEY ("reverses_entry_id") REFERENCES "ledger_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================
-- [raw SQL] Constraints Prisma cannot express. Hand-written; keep when
-- regenerating. Everything above this line is generated from schema.prisma.
-- =============================================================================

-- Money is integer paise and always positive.
ALTER TABLE "listings"       ADD CONSTRAINT "listings_price_paise_positive"  CHECK ("price_paise" > 0);
ALTER TABLE "orders"         ADD CONSTRAINT "orders_amount_paise_positive"   CHECK ("amount_paise" > 0);
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_amount_paise_positive"   CHECK ("amount_paise" > 0);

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
ALTER TABLE "orders" ADD CONSTRAINT "orders_status_matches_payment_mode" CHECK (
  CASE "payment_mode"
    WHEN 'ESCROW' THEN "status" IN ('pending_payment','paid_held','disputed','completed','refunded','expired','cancelled')
    WHEN 'CASH'   THEN "status" IN ('reserved','completed','cancelled','no_show')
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
