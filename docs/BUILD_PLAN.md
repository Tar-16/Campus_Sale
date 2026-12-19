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

- [x] Order creation reserves the listing (the partial unique index is the guard; a
      losing racer gets a clean 409).
- [x] The full state machine as a single transition function (`orderTransition`), with
      every illegal transition and wrong actor rejected: escrow and cash paths, handover
      confirmation by both sides, row lock plus listing update plus `audit_log` row in one
      transaction.
- [x] Timeout jobs on BullMQ for payment timeout and cash reservation timeout, idempotent,
      plus a periodic sweep for jobs that were lost.
- [x] Buy flow (escrow or cash with disclaimer) and My Orders page with Buying/Selling tabs;
      actions come from the API's `allowedEvents`. Handover code entry moved to Payments,
      since escrow orders cannot reach `paid_held` until payment capture exists.
- [x] Tests: every legal and illegal transition, wrong actors, concurrent buyers and
      concurrent events on real Postgres, cash disclaimer required, job idempotency (#4).

## Phase: Payments + Escrow (mock provider)

- [x] `PaymentProvider` interface and `MockPaymentProvider` (`PAYMENT_PROVIDER=mock`):
      fake checkout page, signed checkout result, signed mock webhook sent twice (once as a
      retry). Razorpay is one new class; see [ADR 0002](adr/0002-payments-and-escrow.md).
- [x] Webhook endpoint: signature verification on the raw body, idempotent on provider event
      id; callback and webhook converge on one idempotent apply, safe in any order.
- [x] Replace the placeholder "Pay" button; 6-digit handover code entry for escrow
      handover (moved from Orders); auto-release job after the dispute window.
- [x] Ledger entries for capture, release, platform fee and refund, balanced per group
      (deferred constraint trigger checks it at commit). Seller earnings come from the ledger.
- [x] Dispute flow and admin decision (refund or release).
- [x] Tests: duplicate webhooks change nothing, a bad signature is rejected, debits equal
      credits for every movement, auto-release after the dispute window; also the
      callback/webhook race, payment after expiry refunded, retry after a failed payment,
      handover attempt limit and dispute resolution both ways (#5).

## Phase: Chat + Trust

- [x] Realtime chat on Socket.IO (instead of polling): one conversation per order plus a
      "message seller" conversation per buyer per listing. Sockets authenticate with the
      access token and handle its expiry; only participants can join or read; messages
      are persisted, validated, length-limited and rate-limited; history is cursor-paged.
      See [ADR 0003](adr/0003-realtime-and-moderation.md).
- [x] In-app notifications (order status changes, new messages, disputes): written in the
      event's transaction, pushed over the socket, listed over REST; bell with unread count.
- [x] Reviews after a completed order, one per party per order, 1-5 stars plus text; the
      seller's average and count on listings, search results and profiles.
- [x] Reports on listings and users, and an admin moderation page: hide/restore listings,
      ban/unban users. A ban cuts off the live session, refresh tokens and sockets.
- [x] Tests: socket auth and token expiry, room permissions, history access, review
      eligibility and uniqueness, report and ban effects including a banned user's live
      session and socket being cut off, plus the new database constraints (#6).

## Phase: Polish + Docs

- [x] UI pass: shared page, header, button, skeleton and error components on every page;
      empty states; error toasts; a 404 page; a landing page for logged-out visitors that
      explains escrow in four steps.
- [x] Mobile and accessibility: every page is checked at 375px for overflow and with
      axe (WCAG A/AA rules) in CI.
- [x] Playwright test of the whole escrow flow in two browsers, with its own API, web build
      and database; runs in CI. CI actions moved to v5.
- [x] Security pass: helmet, CORS origin and trusted proxies from config, validation on
      every route with a test that sends malformed input to each one, no secrets or uploads
      in git, `npm audit` reviewed.
- [x] `npm run demo:reset`: erases the local database and rebuilds it with orders in every
      state, disputes, reviews, chats and reports. Refuses any host but localhost.
      (`npm run db:seed` still adds listings only.)
- [x] README with architecture, the state machine, the concurrency story and setup.
- [x] ADRs for the decisions worth explaining (0001 to 0003); DEFERRED.md updated (#7).

## Phase: Noticeboard UI

- [x] The whole web app restyled as a campus noticeboard: new colours, type, header, listing
      cards, order page and toasts. Visual only, with no API or data changes (#8).

## Phase: Deployment

- [x] Ready to host on Neon, Render and Vercel: demo mode with one-click sign-in, demo photos
      served by the web app, `render.yaml`, `vercel.ts`, a guarded remote `demo:reset` and
      [DEPLOY.md](DEPLOY.md).
- [ ] Deploy it and put the URL in the README.

## Skipped or only partly done

Ticked above, but worth being plain about:

- **The accessibility check is automated only.** axe finds a part of the problems; nobody has
  gone through the app with a screen reader.
- **One `npm audit` advisory is open**, in the Prisma CLI's dependencies.
- **Payments and payouts are simulated**, and nothing is deployed yet.

The accessibility pass aside, these are tracked in [DEFERRED.md](DEFERRED.md), along
with everything cut from the original scope.
