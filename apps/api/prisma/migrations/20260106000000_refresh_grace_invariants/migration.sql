-- =============================================================================
-- Hand-written invariants for the refresh-token grace window.
-- Table columns live in 20260105000000_refresh_grace (Prisma-generated).
-- =============================================================================

-- The sealed replacement and its deadline are written together and cleared
-- together; one without the other would be either an unusable blob or an
-- unbounded window.
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_grace_pair"
  CHECK (("grace_token" IS NULL) = ("grace_until" IS NULL));

-- A grace window only makes sense on a token that was actually rotated.
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_grace_requires_replacement"
  CHECK ("grace_token" IS NULL OR "replaced_by" IS NOT NULL);
