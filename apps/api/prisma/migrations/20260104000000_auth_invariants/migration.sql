-- =============================================================================
-- Hand-written invariants for the auth tables (Prisma cannot express CHECKs).
-- Referenced from schema.prisma as "[raw SQL]". The table definitions live in
-- 20260103000000_auth, which is purely Prisma-generated.
-- =============================================================================

-- OTP codes: attempts never negative; email stored lowercase (the app also
-- trims); a code must expire after it was created.
ALTER TABLE "email_otps" ADD CONSTRAINT "email_otps_attempts_non_negative" CHECK ("attempts" >= 0);
ALTER TABLE "email_otps" ADD CONSTRAINT "email_otps_email_lowercase"       CHECK ("email" = lower("email"));
ALTER TABLE "email_otps" ADD CONSTRAINT "email_otps_expires_after_created"  CHECK ("expires_at" > "created_at");

-- Refresh tokens must expire after they were created, and a token can never
-- replace itself.
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_expires_after_created" CHECK ("expires_at" > "created_at");
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_not_self_replaced"     CHECK ("replaced_by" IS NULL OR "replaced_by" <> "id");
