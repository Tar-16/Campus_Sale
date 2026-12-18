-- =============================================================================
-- Hand-written invariants for the Chat + Trust phase. Referenced from
-- schema.prisma as "[raw SQL]". The Prisma-generated part is
-- 20260113000000_chat_trust.
-- =============================================================================

-- --- conversations -----------------------------------------------------------

-- An ORDER conversation belongs to exactly one order; a LISTING conversation
-- (asking the seller before buying) belongs to none.
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_kind_order" CHECK (
  ("kind" = 'ORDER') = ("order_id" IS NOT NULL)
);
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_two_parties"
  CHECK ("buyer_id" <> "seller_id");

-- "Message seller": one conversation per buyer per listing, so a second click
-- (or two tabs at once) finds the first one instead of starting another.
CREATE UNIQUE INDEX "conversations_one_listing_thread_per_buyer"
  ON "conversations" ("listing_id", "buyer_id")
  WHERE "kind" = 'LISTING';

-- --- messages ----------------------------------------------------------------

-- A hard ceiling; the API enforces the tighter, configurable limit.
ALTER TABLE "messages" ADD CONSTRAINT "messages_body_length"
  CHECK (char_length("body") BETWEEN 1 AND 4000);

-- --- notifications -----------------------------------------------------------

-- A busy conversation must not bury the bell: at most one UNREAD message
-- notification per user and conversation. A later message updates that row.
CREATE UNIQUE INDEX "notifications_one_unread_per_conversation"
  ON "notifications" ("user_id", "conversation_id")
  WHERE "type" = 'NEW_MESSAGE' AND "read_at" IS NULL;

-- Unread count for the bell.
CREATE INDEX "notifications_unread_by_user"
  ON "notifications" ("user_id")
  WHERE "read_at" IS NULL;

-- --- reviews -----------------------------------------------------------------

ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rating_range"
  CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_not_self"
  CHECK ("reviewer_id" <> "reviewee_id");
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_text_length"
  CHECK (char_length("text") <= 2000);

-- --- reports -----------------------------------------------------------------

-- Exactly the target column that matches target_type is set.
ALTER TABLE "reports" ADD CONSTRAINT "reports_target_matches_type" CHECK (
  ("target_type" = 'LISTING' AND "listing_id" IS NOT NULL AND "target_user_id" IS NULL)
  OR ("target_type" = 'USER' AND "target_user_id" IS NOT NULL AND "listing_id" IS NULL)
);
ALTER TABLE "reports" ADD CONSTRAINT "reports_not_self"
  CHECK ("target_user_id" IS NULL OR "target_user_id" <> "reporter_id");
ALTER TABLE "reports" ADD CONSTRAINT "reports_details_length"
  CHECK (char_length("details") <= 2000);
-- A resolved or dismissed report records when.
ALTER TABLE "reports" ADD CONSTRAINT "reports_resolution_recorded"
  CHECK (("status" = 'OPEN') = ("resolved_at" IS NULL));

-- One OPEN report per reporter per target: repeated clicks do not flood the queue.
CREATE UNIQUE INDEX "reports_one_open_per_listing"
  ON "reports" ("reporter_id", "listing_id")
  WHERE "status" = 'OPEN' AND "listing_id" IS NOT NULL;
CREATE UNIQUE INDEX "reports_one_open_per_user"
  ON "reports" ("reporter_id", "target_user_id")
  WHERE "status" = 'OPEN' AND "target_user_id" IS NOT NULL;

-- --- moderation --------------------------------------------------------------

-- Search only ever reads visible listings; keep that the cheap case.
CREATE INDEX "listings_visible_status_created"
  ON "listings" ("status", "created_at" DESC, "id" DESC)
  WHERE "hidden_at" IS NULL;
