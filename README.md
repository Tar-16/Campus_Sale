# Campus Sale

![The landing page: "The seller gets paid when the item is in your hands", beside a sample handover code](docs/screenshots/landing.png)

[![CI](https://github.com/Tar-16/Campus_Sale/actions/workflows/ci.yml/badge.svg)](https://github.com/Tar-16/Campus_Sale/actions/workflows/ci.yml)

A second-hand marketplace for one college, with escrow. Students sell cycles,
textbooks and hostel gear to each other, usually through a group chat, and one
side always has to go first: pay a stranger and hope, or hand over the item and
hope. Campus Sale holds the buyer's money until they have met the seller, checked
the item and given them a 6-digit code. The seller entering that code is what
releases the payment. If something is wrong, the buyer raises a dispute while the
money is still held, and an admin decides.

> **Payments are simulated.** The app runs against a mock payment provider, and
> seller payouts exist only in its ledger. No real money moves. The order, ledger
> and webhook code is written for a real provider, and Razorpay is planned behind
> the same interface ([ADR 0002](docs/adr/0002-payments-and-escrow.md)).

## Live demo

**https://YOUR-APP.vercel.app** (placeholder: not deployed yet)

Pick "Try as buyer", "Try as seller" or "Try as admin"; no sign-up or email needed.
**The first load can take about a minute**, because the API is on a free host that
sleeps when nobody is using it. Payments are test payments, everyone shares the
same three accounts, and the data is reset from time to time.

To host your own: [docs/DEPLOY.md](docs/DEPLOY.md).

## Tour

One sale from search to payout, as both people see it.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/browse.png" alt="Browse page with a search for cycle, filters applied and three results"><br>
      <b>1. Browse.</b> Kabir searches for a used cycle.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/listing.png" alt="Listing page for a Hero Sprint Pro 26T cycle at ₹4,200"><br>
      <b>2. Listing.</b> Price, seller rating, where to meet.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/checkout.png" alt="Mock checkout page for ₹4,200, marked as a test payment"><br>
      <b>3. Checkout.</b> Kabir pays; the money is held.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/chat.png" alt="Chat between the buyer and the seller about the order"><br>
      <b>4. Chat.</b> The two arrange to meet.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/order-held-in-escrow.png" alt="Order page held in escrow, showing the buyer a 6-digit handover code"><br>
      <b>5. Handover code.</b> Only the buyer sees it.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/seller-enters-code.png" alt="The same order for the seller, with the code typed in"><br>
      <b>6. Handover.</b> Aarav, the seller, enters it.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/order-completed.png" alt="Completed order with all four progress steps ticked"><br>
      <b>7. Completed.</b> The payment is released.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/earnings.png" alt="Earnings page with ₹6,250 released and ₹1,800 held in escrow"><br>
      <b>8. Earnings.</b> Aarav's total includes the ₹4,200.
    </td>
  </tr>
</table>

**Admin.** If the buyer raises a dispute, an admin decides who gets the held money.

![Admin page with two open disputes, each with refund and release buttons](docs/screenshots/admin-disputes.png)

**Mobile.** The same pages at 390px, with the tabs folded into a menu.

<img src="docs/screenshots/browse-mobile.png" alt="Browse page on a 390px wide phone" width="260">

## Features

- **Sign-in** with a one-time code sent to a college email address. No passwords.
- **Listings** with photos, condition, price and a meeting place; search that
  tolerates typos, filters, sorting and a wishlist.
- **Two ways to buy:** escrow, or cash in person if the seller allows it. The site
  does not mediate cash orders, and both sides accept that before one is made.
- **Escrow:** checkout, held payment, handover code, automatic release if the
  dispute window closes quietly, cancellation with a full refund.
- **Disputes**, decided by an admin, with a note kept in the order's audit log.
- **Seller earnings**, added up from the ledger.
- **Chat** in real time, per order and before buying, plus in-app notifications.
- **Reviews** by both sides after a completed order.
- **Moderation:** reports, hidden listings, and bans that end the user's live
  session and chat connection straight away.

## Architecture

```mermaid
flowchart LR
    Web["Web app<br/>React, TanStack Query"]

    subgraph API["API: one Express process"]
        Auth["Auth<br/>OTP, tokens"]
        Listings["Listings<br/>and search"]
        Orders["Orders<br/>state machine"]
        Escrow["Payments, escrow<br/>and ledger"]
        Trust["Reviews, reports<br/>and moderation"]
        Chat["Chat and<br/>notifications"]
        Jobs["Timeout jobs<br/>and sweep"]
        Sockets["Socket.IO"]
    end

    PG[("Postgres<br/>data and invariants")]
    Redis[("Redis<br/>BullMQ, rate limits")]
    Disk["Image storage<br/>local disk"]
    Mail["Mailpit<br/>local inbox"]
    Provider["PaymentProvider<br/>mock now, Razorpay planned"]

    Web -- REST --> API
    Web <-- live updates --> Sockets
    Chat --> Sockets
    Escrow -- payment events --> Orders
    Jobs -- timeouts --> Orders
    API --> PG
    Auth --> Redis
    Jobs <--> Redis
    Listings --> Disk
    Auth -- login codes --> Mail
    Escrow -- checkout, refund --> Provider
    Provider -- signed webhooks --> Escrow
```

Postgres is the source of truth for everything. Redis holds only timeout jobs and
rate-limit counters. If it loses a job, a periodic sweep, set up each time the API
starts, finds the overdue order in Postgres.

## The order state machine

```mermaid
stateDiagram-v2
    state "Escrow order" as Escrow {
        [*] --> pending_payment: buyer orders
        pending_payment --> paid_held: payment captured
        pending_payment --> expired: payment timeout
        pending_payment --> cancelled: buyer cancels
        paid_held --> completed: seller enters the handover code
        paid_held --> completed: dispute window closes
        paid_held --> refunded: either side cancels
        paid_held --> disputed: buyer raises a dispute
        disputed --> refunded: admin refunds
        disputed --> completed: admin releases
    }
    state "Cash order" as Cash {
        state "completed" as cash_completed
        state "cancelled" as cash_cancelled
        [*] --> reserved: buyer reserves
        reserved --> cash_completed: both sides confirm the meetup
        reserved --> cash_cancelled: either side cancels
        reserved --> no_show: reservation timeout
    }
```

Anything not drawn here is rejected. The full rules are in
[order-state-machine.md](docs/order-state-machine.md).

## Engineering highlights

**Rules the database enforces.** The promises that matter hold even if the
application code is wrong. A partial unique index allows
[one active order per listing](apps/api/prisma/migrations/20260102000000_invariants/migration.sql).
The ledger and audit log are append-only: triggers reject `UPDATE`, `DELETE` and
`TRUNCATE`. Money is an integer number of paise. The
[invariant tests](apps/api/src/invariants.test.ts) try to break each rule with
direct writes.

**One function changes an order's status.**
[`orderTransition`](apps/api/src/orders/stateMachine.ts) looks up the event in a
table, locks the order row, checks who is asking, and writes the status, the
listing, the ledger movement, the audit row and the notifications in one
transaction. The web app draws its buttons from the same table.

**Races are tested on a real Postgres.** In
[the concurrency tests](apps/api/src/orders/concurrency.pg.test.ts), 10 buyers
order the same item at once, five times over: each round ends with exactly one
order and nine clean `409`s. Others race a buyer's confirmation against the
seller's, a payment against its own timeout, and a checkout callback against the
webhook and its retry.

**Webhooks can arrive twice, late or out of order.** The HMAC signature is checked
on the exact bytes received, and a unique event id turns a replay into a no-op.
The browser callback and the webhook go through
[the same code](apps/api/src/payments/service.ts), so whichever arrives first wins
and the other changes nothing. A payment that lands after the order has expired is
recorded and refunded.

**A double-entry ledger.** Every capture, release, fee and refund is a set of debit
and credit lines. A
[deferred constraint trigger](apps/api/prisma/migrations/20260112000000_payments_invariants/migration.sql)
adds each set up at commit and rolls back any that does not balance. Earnings are
a sum over these lines, with no separate balance to drift.

**The handover code.** Only the buyer can see it, and only an HMAC of it is stored.
Wrong guesses are counted under a row lock and saved even though the request
fails, so parallel guesses cannot get past the limit. After five, the buyer has to
show a new code.

**Refresh tokens rotate, and reuse is detected.** Each refresh replaces the token.
Presenting an old one again means it was copied, so every session of that user is
revoked. A 30-second grace window keeps an honest double refresh from logging
people out; the replacement it hands back is stored encrypted under the old token.

The reasoning, including the trade-offs that went the other way:

- [ADR 0001: Authentication](docs/adr/0001-auth.md)
- [ADR 0002: Payments and escrow](docs/adr/0002-payments-and-escrow.md)
- [ADR 0003: Realtime chat, notifications and moderation](docs/adr/0003-realtime-and-moderation.md)

## Tech stack

|             |                                                                          |
| ----------- | ------------------------------------------------------------------------ |
| **API**     | Node, TypeScript, Express 5, Prisma 7, Zod, Socket.IO, BullMQ            |
| **Web**     | React 19, TypeScript, Vite, Tailwind CSS 4, TanStack Query, React Router |
| **Data**    | PostgreSQL 17 (full-text search and `pg_trgm`), Redis 7                  |
| **Tests**   | Vitest, PGlite, Supertest, Testing Library, Playwright, axe              |
| **Tooling** | npm workspaces, Docker Compose, ESLint, Prettier, GitHub Actions         |

## Run it locally

You need Node 22 or newer and Docker.

```bash
npm install
```

Create `.env` from the example, with the placeholder secrets filled in:

```bash
node -e "const fs=require('fs'),c=require('crypto');fs.writeFileSync('.env',fs.readFileSync('.env.example','utf8').replace(/REPLACE_WITH\S*/g,()=>c.randomBytes(36).toString('base64')),{flag:'wx'})"
```

Start Postgres, Redis and Mailpit, then generate the Prisma client:

```bash
docker compose up -d --wait
```

```bash
npm run db:generate
```

Create the tables and fill them with demo data. **This erases the local database**,
and it refuses to run unless `DATABASE_URL` points at localhost
(or `ALLOW_REMOTE_RESET=true` says otherwise, for [a hosted demo](docs/DEPLOY.md)):

```bash
npm run demo:reset
```

Start the API and the web app, each in its own terminal:

```bash
npm run dev:api
```

```bash
npm run dev:web
```

Open http://localhost:5173 and sign in as `aarav@example.edu` (a student who is
buying and selling) or `admin@example.edu`. The login code arrives in Mailpit at
http://localhost:8026. To see both sides of a sale, sign in as a second student,
such as `kabir@example.edu`, in a private window.

| Service  | Port                      |
| -------- | ------------------------- |
| Web app  | 5173                      |
| API      | 4000                      |
| Postgres | 5433                      |
| Redis    | 6379                      |
| Mailpit  | 8026 (inbox), 1026 (SMTP) |

The demo listings use free photographs from Unsplash ([credits](docs/CREDITS.md)).
Set `DEMO_PHOTOS=generated` in `.env` for plain coloured tiles instead.

The demo has orders in every state. The open ones have real deadlines, so reset
again if the data is more than a day old. To apply migrations and keep your data,
use `npm run db:migrate -w @campus-sale/api`.

## Tests

| Suite      | Tests | Covers                                                                                                                           |
| ---------- | ----- | -------------------------------------------------------------------------------------------------------------------------------- |
| API        | 592   | Every legal and illegal transition, payments, auth, chat, moderation, malformed input on every route, database invariants, races |
| Web        | 140   | Pages and components against a stubbed API                                                                                       |
| End to end | 5     | A full escrow sale in two browsers; every page at 375px, checked for overflow and with axe; portrait photos                      |

```bash
npm test
```

The API tests run on PGlite, an in-process Postgres, so they need no Docker. The
6 race tests need a real server and are skipped without one. To include them:

```bash
TEST_DATABASE_URL=postgresql://campus:campus@localhost:5433/postgres npm test
```

The end-to-end tests need the Docker services, and a browser the first time. They
start their own API and web app and use their own database, so they leave your
data alone:

```bash
npx playwright install chromium
```

```bash
npm run test:e2e
```

CI runs all of this on every pull request, along with lint, formatting and type
checks.

## Not yet built

The main gaps:

- Real payments and payouts (Razorpay)
- Cloud image storage (uploads to the hosted demo are lost when its API restarts)
- A real email provider
- More than one API instance: live chat updates stay inside one process
- Load testing, structured logs and metrics

[DEFERRED.md](docs/DEFERRED.md) has the whole list, with what each item would take.
