# Build plan

One branch and one PR per phase, merged into `main` with a merge commit once CI
passes. Tick items as they land and add the PR number.

Cut scope is tracked separately in [DEFERRED.md](DEFERRED.md); the order rules
these phases implement are in [order-state-machine.md](order-state-machine.md).

---

## Done

- [x] **Foundation** — monorepo, Docker (Postgres, Redis, Mailpit), ESLint, Prettier, Vitest, CI.
- [x] **Schema and invariants** — money as integer paise, one active order per listing,
      webhook dedupe, append-only ledger, cash opt-in. Constraints live in the database,
      split from the Prisma-generated migrations (#1).
- [x] **Auth** — email OTP, hashed codes, rotating refresh tokens with replay detection
      and a grace window, `requireAuth` / `requireRole`, `make-admin` (#1, this branch).
- [x] **Frontend shell** — Tailwind, React Router, TanStack Query, API client with
      automatic token refresh, login pages (this branch).
- [x] **Listings + Search** — categories, listing CRUD with ownership rules, images behind
      `StorageProvider`, Postgres full-text search with `pg_trgm`, wishlist, browse/detail/form
      pages and a seed script (#3).

## Phase: Orders

- [ ] Order creation reserves the listing (the partial unique index is the guard).
- [ ] The full state machine as a single transition function, with every illegal
      transition rejected: escrow and cash paths, handover confirmation by both sides.
- [ ] Timeout sweeper for payment timeout and cash reservation timeout.
- [ ] Buyer and seller order pages, handover code entry.
- [ ] Tests: every legal transition, a sample of illegal ones, concurrent buyers on one
      listing, cash disclaimer required before `reserved`.

## Phase: Payments + Escrow (mock provider)

- [ ] `PaymentProvider` interface and `MockPaymentProvider` (`PAYMENT_PROVIDER=mock`):
      fake checkout page, signed mock webhook.
- [ ] Webhook endpoint: signature verification, idempotent on provider event id.
- [ ] Ledger entries for capture, release, platform fee and refund, balanced per group.
- [ ] Dispute flow and admin decision (refund or release).
- [ ] Tests: duplicate webhooks change nothing, a bad signature is rejected, debits equal
      credits for every movement, auto-release after the dispute window.

## Phase: Chat + Trust

- [ ] Per-order chat (polling first; realtime only if time allows).
- [ ] Reviews after a completed order, one per party per order.
- [ ] Reports and a minimal admin queue.
- [ ] Tests: only the two parties to an order can read or post in its chat; a review
      requires a completed order.

## Phase: Polish + Docs

- [ ] README with setup, screenshots, architecture and the concurrency story.
- [x] Seed script with demo data (landed with Listings + Search: `npm run db:seed`).
- [ ] Empty, loading and error states; accessibility pass; mobile check.
- [ ] ADRs for the decisions worth explaining; update DEFERRED.md with what was cut.
