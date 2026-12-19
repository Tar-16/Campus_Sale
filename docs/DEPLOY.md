# Deploying the demo

A public demo on free plans: Postgres on Neon, the API and Redis on Render, the web app on
Vercel. It runs in demo mode: visitors sign in with one click, payments are simulated and no
emails are sent.

```
browser ── https://<web>.vercel.app ──────── static files, /demo photos        (Vercel)
        ── https://<web>.vercel.app/api/* ── forwarded to the API              (Vercel → Render)
        ── wss://<api>.onrender.com ──────── chat socket, straight to the API  (Render)

API ── Postgres (Neon) · Redis (Render Key Value, private network)
```

Requests go through Vercel so that the refresh cookie belongs to the web app's own site.
Otherwise it would be a third-party cookie, which browsers block. The chat socket needs no cookie:
it connects to Render directly and signs in with the access token.

**Never turn on `DEMO_MODE` where real people have accounts.** "Try as admin" gives every
visitor an admin session.

## Before you start

- `main` has this code and its CI is green.
- You have accounts on [Neon](https://console.neon.tech), [Render](https://dashboard.render.com)
  and [Vercel](https://vercel.com), the last two connected to GitHub with access to this
  repository.
- The project runs on your machine (`npm install`, a filled-in `.env`): the demo data is loaded
  from there.

The order matters: Render needs the database, Vercel needs the API's address, and the demo data
needs the tables, which the API creates when it first starts.

## 1. Neon: the database

1. **New Project**. Name `campus-sale`, Postgres 17, region **AWS Asia Pacific (Singapore)**.
   Any region works; keep it next to the API's (`region` in [render.yaml](../render.yaml)).
2. Click **Connect** and turn **Connection pooling off**. The host must not contain `-pooler`:
   migrations need a direct connection, and one small API does not need the pooler.
3. Copy the connection string. This is `DATABASE_URL`. Treat it as a password.

## 2. Render: the API and Redis

1. **New > Blueprint**, then **Connect** next to this repository. Render reads
   [render.yaml](../render.yaml), which describes both services and most variables.
2. Fill in the two values it asks for:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | the string from Neon |
   | `WEB_ORIGIN` | the web app's URL, `https://campus-sale.vercel.app`. A guess is fine; step 4 corrects it |

3. **Deploy Blueprint**. The first build takes a few minutes. Its log should end with
   `14 migrations` (or more) applied and `api listening on :10000`.
4. Copy the API's URL from the top of the `campus-sale-api` page, such as
   `https://campus-sale-api.onrender.com`. Render adds a suffix if the name is taken.
5. Open `<API URL>/health`. It answers `{"ok":true}`.

A workspace can have one free Key Value instance. If you already have one, either delete it or
point `REDIS_URL` at it.

## 3. Vercel: the web app

1. **Add New… > Project**, then **Import** this repository.
2. Set **Root Directory** to `apps/web`. Leave the framework and build settings alone:
   [vercel.ts](../apps/web/vercel.ts) has them.
3. No environment variables are needed if the API's URL from step 2 is
   `https://campus-sale-api.onrender.com`, which `vercel.ts` uses by default. If Render gave yours
   another name, add it under **Environment Variables**:

   | Variable | Value |
   | --- | --- |
   | `API_ORIGIN` (optional) | the API's URL from step 2 |

4. **Deploy**, then copy the production domain, such as `https://campus-sale.vercel.app`.

`API_ORIGIN` is read at build time: after changing it, redeploy. The default is written out in
`vercel.ts` because the import screen reads that file before the project has any variables. To
change the default itself, change both places it appears there.

## 4. Render again: the web app's address

On `campus-sale-api`, open **Environment**, set `WEB_ORIGIN` to the production domain from step 3
(no path) and save with a deploy. Skip this if your guess in step 2 was right.

The demo photos' URLs are built from it, so a wrong value shows as missing photos.

## 5. Your machine: the demo data

**This erases the database in `DATABASE_URL`.** From the repository, on an up-to-date `main`:

```bash
printf 'Paste the Neon string, then press Enter: '; read -rs NEON_URL; echo; ALLOW_REMOTE_RESET=true ALLOWED_EMAIL_DOMAINS=example.edu DEMO_PHOTOS=real DATABASE_URL="$NEON_URL" npm run demo:reset; unset NEON_URL
```

- It asks for the connection string from step 1, so the password stays out of your shell history.
  Nothing shows as you paste.
- It takes a few minutes against a remote database, most of them silent.

- Without `ALLOW_REMOTE_RESET=true`, exactly that, `demo:reset` refuses any database that is not
  on localhost. Type it each time; do not put it in `.env`.
- It prints the database it is erasing, then the accounts.
- `ALLOWED_EMAIL_DOMAINS` must match the API's, or the "Try as" buttons find no accounts.

Run it again whenever you want the demo fresh. **Nothing resets it automatically**, and its open
orders have real deadlines, so do it the day you share the link. The API can stay up: it
leaves overdue orders alone until the reset is done. Anyone signed in is signed out.

## 6. Check it

1. Open the web app. The first load can take about a minute while the API wakes up. The banner
   says "Demo · test payments only · data resets".
2. **Try as buyer**, then reload the page. Still signed in: the cookie works.
3. Photos show on Browse.
4. Open the same conversation as buyer and, in a private window, as seller. A message appears on
   the other side without a reload: the socket works.
5. Check `TRUST_PROXY`. It tells the API how many proxies to look past for the visitor's address,
   which the sign-in rate limit counts by. Render does not document how many it has, so `4`
   (Vercel plus Render's own) is an estimate. Go over the limit on purpose:

   ```bash
   for i in $(seq 35); do curl -s -o /dev/null -w '%{http_code} ' -X POST https://campus-sale.vercel.app/api/auth/logout; done
   ```

   The last few answers are `429`, and the API's log on Render has a line
   `rate limit "auth" reached by <address>`. That address should be yours
   (`curl https://api.ipify.org`). If it is another one, find yours in the `X-Forwarded-For` list
   on the same line, count its place from the right, starting at 1, and put that number in
   `render.yaml`. Too low a number makes all visitors share one limit; too high lets someone who
   calls the API directly make up an address and dodge it.

Then put the web app's URL in the README's "Live demo" section.

## Every variable

### API (Render)

Set by `render.yaml` unless the last column says otherwise. The rest of the API's settings have
defaults, listed in [.env.example](../.env.example).

| Variable | Example | What it does | Where from |
| --- | --- | --- | --- |
| `DATABASE_URL` | `postgresql://user:pass@ep-x.ap-southeast-1.aws.neon.tech/neondb?sslmode=require` | Postgres, direct connection | **you**, from Neon |
| `WEB_ORIGIN` | `https://campus-sale.vercel.app` | The one origin CORS allows; base of checkout and demo photo URLs | **you**, from Vercel |
| `REDIS_URL` | `redis://red-abc123:6379` | Rate limits and BullMQ jobs | the Key Value instance |
| `JWT_SECRET` | 32+ random characters | Signs access tokens | generated by Render |
| `AUTH_HASH_SECRET` | 32+ random characters | Keys the hashes of codes and refresh tokens | generated by Render |
| `MOCK_WEBHOOK_SECRET` | 16+ random characters | Signs the mock payment provider's webhooks | generated by Render |
| `NODE_ENV` | `production` | Turns on HSTS and the Secure cookie default | `render.yaml` |
| `NODE_VERSION` | `22` | Node version, the same as CI | `render.yaml` |
| `DEMO_MODE` | `true` | One-click sign-in, no emails, the banner. Only `true` turns it on | `render.yaml` |
| `ALLOWED_EMAIL_DOMAINS` | `example.edu` | Domain of the demo accounts | `render.yaml` |
| `COOKIE_PATH` | `/api/auth` | Where the browser sends the refresh cookie: the path it sees, so with `/api` | `render.yaml` |
| `COOKIE_SECURE` | `true` | Refresh cookie over HTTPS only | `render.yaml` |
| `TRUST_PROXY` | `4` | Proxies to look past for the visitor's address (step 6) | `render.yaml` |
| `PORT` | `10000` | Port to listen on | set by Render |
| `RENDER_EXTERNAL_URL` | `https://campus-sale-api.onrender.com` | The API's public URL, for uploaded images and the mock webhooks | set by Render |
| `API_PUBLIC_URL` | `https://api.example.com` | Overrides the line above; only for a custom domain | not set |

Change a value that comes from `render.yaml` in the file, not the dashboard: the next Blueprint
sync puts the file's value back.

### Web (Vercel)

| Variable | Example | What it does |
| --- | --- | --- |
| `API_ORIGIN` | `https://other-api.onrender.com` | Optional. Where `/api/*` is forwarded and the chat socket connects, instead of `https://campus-sale-api.onrender.com` |

`vercel.ts` sets `VITE_API_URL` (`/api`) and `VITE_SOCKET_URL` for the build.

### Loading the demo data (your machine)

| Variable | Example | What it does |
| --- | --- | --- |
| `DATABASE_URL` | the Neon string | The database to erase and fill |
| `ALLOW_REMOTE_RESET` | `true` | Allows a database that is not on localhost |
| `ALLOWED_EMAIL_DOMAINS` | `example.edu` | Domain of the demo accounts; the same as the API's |
| `DEMO_PHOTOS` | `real` | The photos the web app serves. `generated` writes to your disk, so it is refused here |

## Later deploys

A merge to `main` deploys both: Render once CI passes, Vercel at once. New migrations run when the
API starts, before it takes traffic; if one fails, Render keeps the old version running.

## What the free plans cost you

- **The API sleeps** after 15 minutes without traffic and takes about a minute to wake. Order
  deadlines are not checked while it sleeps; the sweep catches up when it wakes.
- **Uploaded photos do not last.** New uploads go through the `StorageProvider` to the API's
  disk, and Render's free plan wipes it on every deploy, restart and sleep. Those listings then
  show a broken image. The demo photos are safe: they are static files of the web app
  (`apps/web/public/demo`). The fix is "Cloud image storage" in [DEFERRED.md](DEFERRED.md).
- **Redis is memory only.** A restart loses rate-limit counts and scheduled jobs. The sweep finds
  overdue orders without them, and is itself scheduled again when the API starts.
- **Visitors share three accounts**, so they see each other's orders and messages. The three
  cannot be banned from inside the app; anything else a visitor breaks lasts until the next reset.

## If something is wrong

| What you see | Likely cause |
| --- | --- |
| "The demo data is being reset" that does not go away | Step 5 has not run, or used another `ALLOWED_EMAIL_DOMAINS` |
| Signed out after every reload | `COOKIE_PATH` is not `/api/auth` |
| No "Try as" buttons | `DEMO_MODE` is not `true`, or the API is down: open `<web>/api/config` |
| Photos missing | `WEB_ORIGIN` is not the web app's URL (step 4) |
| Chat needs a reload | The API has another URL and `API_ORIGIN` is not set to it, or it changed without a redeploy on Vercel |
| The API stops at start with "Invalid environment configuration" | The log names the variable |
| "Too many requests" for everyone | `TRUST_PROXY` is too low (step 6) |
