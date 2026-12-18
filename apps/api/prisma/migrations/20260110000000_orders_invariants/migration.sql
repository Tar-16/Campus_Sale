-- =============================================================================
-- Hand-written invariants for the Orders phase. Referenced from schema.prisma
-- as "[raw SQL]". The Prisma-generated part is 20260109000000_orders.
-- =============================================================================

-- A system event has no user behind it; every other event has exactly one.
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_matches_type" CHECK (
  ("actor_type" = 'system') = ("actor_id" IS NULL)
);

-- audit_log is APPEND-ONLY, like ledger_entries: reject UPDATE, DELETE and TRUNCATE.
CREATE FUNCTION "audit_log_reject_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER "audit_log_no_update_delete"
  BEFORE UPDATE OR DELETE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_reject_mutation"();

CREATE TRIGGER "audit_log_no_truncate"
  BEFORE TRUNCATE ON "audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_log_reject_mutation"();
