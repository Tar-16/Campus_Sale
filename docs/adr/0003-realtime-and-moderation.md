# ADR 0003: Realtime chat, notifications and moderation

Status: accepted

## Context

Buyers and sellers need to talk before and during an order, hear about order
changes without refreshing, rate each other, and report bad actors. Admins need
to act on reports. Chat and notifications are the first long-lived connections
in the system; moderation is the first time an admin can take something away
from a user who still holds valid tokens.

## Decision

### 1. Socket.IO on the API's HTTP server, Postgres as the source of truth

`chat/socket.ts` attaches one Socket.IO server to the same HTTP server (and
port) as the REST API. Every message and notification is written to Postgres
first; the socket only announces committed rows. Producers publish to an
in-process `RealtimeBus` (`realtime/bus.ts`) **after** their transaction commits,
so a browser is never told about something that rolled back.

Everything the socket delivers is also served over REST (`GET
/conversations/:id/messages`, `GET /notifications`, `/notifications/unread-count`),
so a user who was offline or whose socket dropped loses nothing. Sending also
has a REST fallback (`POST /conversations/:id/messages`); both paths go through
`ChatService`, which owns the rules: participants only, trimmed and
length-limited bodies (`CHAT_MESSAGE_MAX_LENGTH`, 4000 hard cap in a CHECK),
and a per-user send rate limit (`CHAT_RATE_LIMIT_*`, fixed window in Redis,
failing open like the auth limiter).

### 2. Socket authentication and token expiry

The handshake carries the access token (`auth: { token }`). The server runs the
same `checkAccess` as `requireAuth`: signature, expiry, and the account not
banned. A rejected handshake reaches the client as a `connect_error` whose
message is the code. `token_expired` is distinguished from `unauthorized` so the
web app refreshes (through the ApiClient's single-flight refresh) and reconnects;
`account_banned` ends the session.

An access token lives 15 minutes; a socket can live for hours. The server arms
a timer for the token's `exp`, then emits `auth_expired` and disconnects; every
event also re-checks the expiry. The client's `auth` option is a function, so a
reconnect always sends the current token.

### 3. Rooms are joined only after a membership check

`user:<id>` is joined automatically and carries notifications.
`conversation:<id>` is joined on request, only after `ChatService` confirms the
user is the conversation's buyer or seller. Non-participants (admins included:
chat is private to the two sides) get the same `conversation_not_found` as for
an id that does not exist.

### 4. Conversations: one per order, one per buyer per listing

An `ORDER` conversation is keyed by `order_id` (unique). A `LISTING` ("message
seller") conversation is unique on `(listing_id, buyer_id)` by a partial index.
Both are created on first open; concurrent opens race on the unique key and the
loser re-reads. A CHECK ties `kind` to `order_id`.

### 5. Notifications are part of the event

`orderTransition` writes the parties' notifications in the same transaction as
the status change and the audit row (`notifications/service.ts`); order creation
does the same. The actor is not notified of their own action; a new dispute
also notifies every admin. Message notifications collapse to one unread row per
user and conversation (partial unique index), so a chatty conversation rings
the bell once.

### 6. Reviews derive everything from the order

`POST /orders/:id/reviews` accepts only a rating (1-5, CHECK) and text. The
order must be `completed` and the caller one of its parties; reviewee and
`reviewee_role` come from the order, never the request. `UNIQUE (order_id,
reviewer_id)` makes "one per side per order" hold under concurrent submits. A
seller's rating averages only reviews received as a seller.

### 7. Moderation: hiding is a flag, banning cuts every channel

A hidden listing has `hidden_at` set, separate from `status`, because an order
already running on it must keep moving it `RESERVED -> SOLD/ACTIVE` through
`orderTransition`, and a restore must not forget its status. Hidden listings
(and every listing of a banned seller) are left out of search, detail and
wishlists for everyone but the seller and admins, and `createOrder` refuses
them. Existing orders continue under the normal rules.

A ban sets `users.banned_at`, which is checked on:

- every authenticated request (`requireAuth` now reads the user row: one
  primary-key lookup buys an immediate cut-off instead of waiting up to 15
  minutes for the access token to expire);
- every socket handshake, plus an immediate `disconnectSockets` through the bus;
- `/auth/refresh` (and all refresh tokens are revoked at ban time);
- `/auth/verify-otp`, even with a correct code.

So a banned user cannot log in, refresh, list, buy or chat. Admins cannot be
banned through the API, and an admin cannot ban themself.

## Consequences

- One API process. Several instances would need the Socket.IO Redis adapter for
  rooms and a cross-process bus (Redis pub/sub or Postgres `LISTEN/NOTIFY`) in
  place of the in-process `RealtimeBus`. The REST side already works unchanged.
- `requireAuth` costs one indexed read per request. Worth it; a cache would
  reintroduce the delay the lookup exists to remove.
- A banned seller's running escrow orders cannot be completed by them (they
  cannot enter the handover code); the buyer can cancel or dispute, and
  auto-release still runs.
- There is no moderation action log beyond the resolved reports and the
  `hidden_reason` / `ban_reason` columns (see DEFERRED.md).
