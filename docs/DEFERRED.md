# Deferred features

Features cut or simplified to finish the campus resale marketplace in one day (December 2026).
Each item says what was planned, what the one-day build does instead, and what implementing it properly involves.

Tick an item off when it is done, and add a short note or link to the commit.

---

## Payments and money

- [ ] **Razorpay test-mode checkout (replace the mock provider)**
  - *One-day build:* a `MockPaymentProvider` marks orders as paid through a fake checkout page and a signed mock webhook.
  - *Status:* the interface and mock landed with the Payments + Escrow phase; the steps for
    the Razorpay class are in [ADR 0002](adr/0002-payments-and-escrow.md).
  - *To do:* sign up for Razorpay, switch to Test Mode, add `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` to config, write `RazorpayProvider` implementing the same `PaymentProvider` interface (create order, verify checkout signature, verify webhook signature, refund), open Razorpay Checkout on the frontend, and select the provider with `PAYMENT_PROVIDER=razorpay`. The order, ledger and webhook-dedupe code should not need to change; if it does, the interface leaked.

- [ ] **Real escrow payouts with Razorpay Route**
  - *Planned:* hold the seller's share as a Route transfer with `on_hold: true`, release it on handover.
  - *One-day build:* escrow hold and release live only in our ledger; the payout is simulated behind `PaymentProvider`.
  - *To do:* check whether Route is enabled on the test account (it may need Razorpay support to activate), add linked accounts for sellers, create transfers from captured payments, release or reverse them from the order transitions. Keep the ledger as the source of truth.

- [ ] **Webhooks working locally**
  - *One-day build:* payment confirmed by verifying the checkout signature on the server; the webhook endpoint exists and is tested, but Razorpay can't reach localhost.
  - *To do:* expose the API with a tunnel (for example ngrok or Cloudflare Tunnel), register the webhook URL in the Razorpay test dashboard, and test real deliveries and retries.

- [ ] **Seller payout requests and bank details**
  - *To do:* let sellers withdraw their ledger balance, with a payout state machine (requested, processing, paid, failed).

## Search and discovery

- [ ] **Meilisearch (or Elasticsearch)**
  - *One-day build:* Postgres full-text search with `pg_trgm`.
  - *To do:* sync listings to Meilisearch through a background job, compare relevance with Postgres search, and write an ADR on why you switched (or didn't).

- [ ] **Fuzzy matching inside a multi-word query**
  - *One-day build:* typo tolerance (pg_trgm `word_similarity` on the title) applies to
    single-word queries only. `word_similarity` compares the whole query against one
    continuous extent of the title, so on a phrase it matches listings containing just one
    of the words: "mountain calculator" would return every cycle and every calculator.
    Multi-word queries therefore use full-text search alone and require every word, which
    means "mountan cycle" finds nothing.
  - *To do:* split the query into words, match each one separately (full-text OR trigram)
    and require all of them, then rank by how well each word matched. Watch the query plan:
    one trigram lookup per word is not free.

- [ ] **"Notify me" alerts**
  - *Planned:* buyers save a search ("used cycle under ₹3000") and get notified when a matching listing appears.
  - *To do:* saved searches table, a job that matches new listings against saved searches, notification delivery.

- [ ] **Automatic expiry of listings past their "sell by" date**
  - *One-day build:* `sell_by` is stored and shown on the listing, but nothing acts on it.
  - *To do:* a scheduled job that marks expired listings and notifies the seller.

## Marketplace features

- [ ] **Semester-start handoff mode:** a seniors-to-juniors flow for books and hostel gear at the start of a semester.
- [ ] **Bundles:** one listing for several items ("my whole first-year kit"), with a bundle price.
- [ ] **Wanted board:** buyers post what they need, sellers respond with listings.
- [ ] **QR code handover**
  - *One-day build:* a 6-digit handover code only.
  - *To do:* show the code as a QR the seller scans with their phone camera.

## Trust and safety

- [ ] **Trust score:** a per-user score from completed orders, reviews, disputes and reports, shown on profiles.
- [ ] **Duplicate-listing detection:** flag near-identical listings (similar title, images or description) from the same or different users.
- [ ] **Suspicious-account flagging:** automatic flags for patterns such as many cancellations, many reports or many no-shows.
- [ ] **Moderation audit log and appeals**
  - *One-day build:* the hide/ban reason is stored on the listing or user, and acted-on
    reports record who resolved them and when.
  - *To do:* an append-only `moderation_actions` table (who did what, when, why, including
    restores and unbans), notifying the affected user, and an appeal flow.

## Chat and notifications

- [ ] **Realtime across several API instances**
  - *One-day build:* one API process; the socket server listens to an in-process event bus
    (see [ADR 0003](adr/0003-realtime-and-moderation.md)).
  - *To do:* add the Socket.IO Redis adapter and move the bus to Redis pub/sub (or Postgres
    `LISTEN/NOTIFY`), so an event raised on one instance reaches sockets on another.
- [ ] **Typing indicators and read receipts** in chat.
- [ ] **Image messages** in chat.
- [ ] **Email notifications** for important events (payment received, dispute opened), not only in-app ones.

## Infrastructure and quality

- [ ] **Cloud image storage**
  - *One-day build:* images stored on local disk behind `StorageProvider`.
  - *On the hosted demo:* Render's free plan wipes that disk on every deploy, restart and sleep,
    so new uploads disappear and leave broken images. The seeded photos are static files of the
    web app and are not affected.
  - *To do:* a Cloudinary or S3-compatible implementation with signed uploads and resizing.

- [ ] **Real email provider**
  - *One-day build:* Mailpit in development behind `EmailSender`.
  - *To do:* an implementation for a real provider (for example Resend) for a deployed demo.

- [ ] **Load test with k6**
  - *To do:* a script for the concurrent-buy scenario, with a result like "N concurrent buyers on one listing, zero double orders, p95 latency X ms". Put the numbers in the README and on the resume.

- [ ] **Logging and metrics**
  - *To do:* structured request logs with request IDs (for example pino), basic metrics such as request latency and job failures, and a health check endpoint for each dependency.

- [ ] **Deployment**
  - *Status:* prepared, not deployed. [DEPLOY.md](DEPLOY.md) has the steps for Neon, Render and
    Vercel; `DEMO_MODE` signs visitors in without email.
  - *To do:* follow it, check `TRUST_PROXY` against the real proxies (step 6), and put the URL in
    the README.

- [ ] **Scheduled demo resets**
  - *Current:* the banner says "data resets", but someone has to run `npm run demo:reset`.
  - *To do:* run it on a schedule (for example a nightly GitHub Actions workflow with the
    database URL as a secret).

- [ ] **Rate limiter behaviour when Redis is down**
  - *Current:* fails open (OTP limits are still enforced in Postgres).
  - *To do:* decide per route whether to fail open or closed, document it in the auth ADR.

## Security

Left open by the security pass in the Polish phase.

- [ ] **`npm audit`: ReDoS in `effect`, through the Prisma CLI**
  - *What:* `prisma` 7.10.1 depends on `@prisma/config`, which depends on `effect` 3.20.0
    ([GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw), high). npm
    counts it as three findings, one per package in the chain.
  - *Why it is open:* the only fix npm offers is going back to Prisma 6.12, and npm
    `overrides` did not take effect on it.
  - *Exposure:* low. The CLI uses it to read our own `prisma.config.ts`; the API does not
    import it and no request reaches it. `npm audit --omit=dev` still lists it, because
    `prisma` is an optional peer dependency of `@prisma/client`.
  - *To do:* upgrade when a Prisma release moves to a fixed `effect`.

- [ ] **A general rate limit for signed-in users**
  - *Current:* login is limited per IP and chat per user. Creating listings, orders,
    reports and uploads is not limited.
  - *To do:* a per-user limit on writes, using the existing `RateLimitStore`.

- [ ] **Security headers for the web app**
  - *Current:* the API sends a strict Content-Security-Policy and the other helmet headers.
    The web app is static files with no server of its own here, so it has none.
  - *To do:* set a CSP, `frame-ancestors` and `nosniff` at whatever hosts the files. The
    policy has to allow the API's origin for requests, WebSockets and images.
