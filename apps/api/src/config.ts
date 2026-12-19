import { isIP } from 'node:net';
import { z } from 'zod';

// All configuration comes from environment variables and is validated ONCE at
// startup (loadConfig throws with a readable message), so a bad deploy fails
// fast instead of failing on the first login.

const csv = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);

/**
 * Express's "trust proxy" from an env string: how many proxies sit in front of
 * the API (a number), or which addresses they have (IPs, CIDR ranges, or the
 * names loopback, linklocal, uniquelocal). 0 or empty trusts nobody.
 *
 * "true" is refused on purpose: it believes whatever X-Forwarded-For the client
 * sent, so anyone could dodge the per-IP rate limit by inventing addresses.
 */
function parseTrustProxy(raw: string, ctx: z.RefinementCtx): false | number | string[] {
  const value = raw.trim().toLowerCase();
  if (value === '' || value === '0' || value === 'false') return false;
  if (/^\d{1,2}$/.test(value)) return Number(value);
  const entries = csv(value);
  const ok = entries.every((e) => {
    if (['loopback', 'linklocal', 'uniquelocal'].includes(e)) return true;
    const [address = '', prefix, ...rest] = e.split('/');
    const version = isIP(address);
    if (version === 0 || rest.length > 0) return false;
    return (
      prefix === undefined ||
      (/^\d{1,3}$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128))
    );
  });
  if (ok && entries.length > 0) return entries;
  ctx.addIssue({
    code: 'custom',
    message: 'TRUST_PROXY must be a number of proxies, or a list of proxy IPs/CIDR ranges',
  });
  return z.NEVER;
}

/** A secret of at least `min` characters that is not .env.example's placeholder. */
const secret = (name: string, min: number) =>
  z
    .string()
    .min(min, `${name} must be at least ${min} characters`)
    .refine(
      (s) => !s.startsWith('REPLACE_WITH'),
      `${name} is still the placeholder from .env.example`,
    );

/**
 * An on/off variable: exactly "true" or "false" (empty counts as not set).
 * Anything else stops the API from starting: "1" or "TRUE" quietly meaning "off",
 * or worse "on", is not something to find out in production.
 */
const flag = z
  .enum(['true', 'false', ''])
  .optional()
  .transform((v) => (v ? v === 'true' : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().optional(),
  // Set by hosts such as Render. API_PORT wins if both are set.
  PORT: z.coerce.number().int().positive().optional(),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

  // Browser origin allowed to call the API with cookies (CORS + credentials).
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  // Reverse proxies in front of the API (see parseTrustProxy). None by default.
  TRUST_PROXY: z.string().default('0').transform(parseTrustProxy),
  // The API's own public base URL. Image URLs are absolute because the web app
  // is served from a different origin, so a relative /uploads path would resolve
  // against the web app and 404.
  API_PUBLIC_URL: z.string().url().optional(),
  // Render sets this to the service's public URL; used when API_PUBLIC_URL is not set.
  RENDER_EXTERNAL_URL: z.string().url().optional(),

  // The refresh cookie. Secure is on in production unless this says otherwise;
  // Safari refuses Secure cookies on http://localhost.
  COOKIE_SECURE: flag,
  // The path the BROWSER sees for the auth routes. It is /api/auth when the web
  // app's host proxies /api/* here; with the wrong path the cookie is never sent
  // back, and every reload signs the user out.
  COOKIE_PATH: z
    .string()
    .regex(/^\/[\w\-./]*$/, 'COOKIE_PATH must be a path that starts with /')
    .default('/auth'),

  // A public demo: one-click sign-in as the seeded buyer, seller and ADMIN, with
  // no code to enter. Anyone who can open the site is then an admin, so it must
  // never be on where real people have accounts.
  DEMO_MODE: flag,

  // Only emails at these domains may sign in, e.g. "college.edu,cs.college.edu".
  ALLOWED_EMAIL_DOMAINS: z
    .string()
    .transform(csv)
    .pipe(z.array(z.string().min(3)).min(1, 'ALLOWED_EMAIL_DOMAINS must list at least one domain')),

  OTP_TTL_MINUTES: z.coerce.number().int().positive().default(10),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().nonnegative().default(60),

  // Signs access tokens (JWT, HS256).
  JWT_SECRET: secret('JWT_SECRET', 32),
  // Keys the HMAC used to hash OTP codes and refresh tokens before storage.
  // Separate from JWT_SECRET so each secret has one purpose.
  AUTH_HASH_SECRET: secret('AUTH_HASH_SECRET', 32),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  // How long a just-rotated refresh token may be presented again and still get
  // the same replacement back, instead of counting as a replay. Covers duplicate
  // or retried refreshes from one client; keep it short.
  REFRESH_GRACE_SECONDS: z.coerce.number().int().nonnegative().default(30),

  // Per-IP limit for all /auth routes (fixed window).
  RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(30),

  // Payments. "mock" is the one-day build's fake provider (see docs/DEFERRED.md);
  // a real provider is added later behind the same interface.
  PAYMENT_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
  // Signs the mock provider's webhook payloads, so the webhook endpoint verifies
  // signatures in development exactly as it will in production.
  MOCK_WEBHOOK_SECRET: secret('MOCK_WEBHOOK_SECRET', 16),
  // The mock provider sends each webhook twice, the second time after this many
  // seconds, to behave like a provider retrying a delivery. 0 sends it once.
  MOCK_WEBHOOK_RETRY_SECONDS: z.coerce.number().int().nonnegative().default(5),
  // Platform fee taken when escrow is released to the seller, in basis points
  // (100 = 1%). 0 means no fee; the ledger then has no PLATFORM_FEE line.
  PLATFORM_FEE_BPS: z.coerce.number().int().min(0).max(10_000).default(0),
  // Wrong handover codes the seller may enter before the code locks and the
  // buyer has to show a new one.
  HANDOVER_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),

  // Orders (docs/order-state-machine.md). Deadlines are config, not constants.
  // An escrow order waiting for payment releases the listing after this long.
  PAYMENT_TIMEOUT_MINUTES: z.coerce.number().int().positive().default(15),
  // A cash reservation becomes a no-show if the meetup is not confirmed in time.
  CASH_RESERVATION_HOURS: z.coerce.number().int().positive().default(48),
  // After payment, the buyer can raise a dispute for this long; then funds auto-release.
  DISPUTE_WINDOW_DAYS: z.coerce.number().int().positive().default(3),
  // How often the sweeper looks for overdue orders a delayed job missed.
  ORDER_SWEEP_SECONDS: z.coerce.number().int().positive().default(60),

  // Where listing images are written. A relative path is resolved against the
  // working directory (apps/api under the npm scripts). Git-ignored: uploads are
  // user data, not code.
  UPLOAD_DIR: z.string().min(1).default('var/uploads'),
  // Per-image cap. Phone photos are a few MB; anything much larger is either a
  // mistake or an attempt to fill the disk.
  UPLOAD_MAX_BYTES: z.coerce.number().int().positive().default(5_000_000),

  // Search: how close a word has to be to the query before a typo still matches
  // (pg_trgm word_similarity, 0-1). 0.4 finds "cycel" -> "cycle" while still
  // rejecting unrelated words; raising it makes search stricter.
  SEARCH_TRIGRAM_THRESHOLD: z.coerce.number().min(0).max(1).default(0.4),
  SEARCH_PAGE_SIZE: z.coerce.number().int().positive().max(100).default(24),

  // Chat. Messages longer than this are refused; the database caps at 4000.
  CHAT_MESSAGE_MAX_LENGTH: z.coerce.number().int().min(1).max(4000).default(2000),
  // Per-user send limit (fixed window): at most MAX messages per WINDOW seconds.
  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  CHAT_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(10),
  // Messages per history page (the API caps any ?limit= at 100).
  CHAT_HISTORY_PAGE_SIZE: z.coerce.number().int().positive().max(100).default(30),

  SMTP_HOST: z.string().default('localhost'),
  // Host port of the local Mailpit (see docker-compose.yml).
  SMTP_PORT: z.coerce.number().int().positive().default(1026),
  EMAIL_FROM: z.string().default('Campus Sale <no-reply@campus-sale.local>'),
});

export interface Config {
  env: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  redisUrl: string;
  webOrigin: string;
  /** Passed to Express as `trust proxy`: false, a hop count, or proxy addresses. */
  trustProxy: false | number | string[];
  apiPublicUrl: string;
  /** One-click sign-in to the seeded accounts, and no emails. See auth/demo.ts. */
  demoMode: boolean;
  allowedEmailDomains: string[];
  otp: { ttlMinutes: number; maxAttempts: number; resendCooldownSeconds: number };
  jwt: { secret: string; accessTtlMinutes: number };
  hashSecret: string;
  refresh: { ttlDays: number; graceSeconds: number };
  payments: {
    provider: 'mock' | 'razorpay';
    mockWebhookSecret: string;
    mockWebhookRetrySeconds: number;
    platformFeeBps: number;
  };
  escrow: { handoverMaxAttempts: number };
  cookie: {
    name: string;
    secure: boolean;
    path: string;
    sameSite: 'lax';
  };
  rateLimit: { windowSeconds: number; maxRequests: number };
  orders: {
    paymentTimeoutMinutes: number;
    cashReservationHours: number;
    disputeWindowDays: number;
    sweepIntervalSeconds: number;
  };
  uploads: { dir: string; maxBytes: number };
  search: { trigramThreshold: number; defaultPageSize: number; maxPageSize: number };
  smtp: { host: string; port: number; from: string };
  chat: {
    messageMaxLength: number;
    rateLimitMax: number;
    rateLimitWindowSeconds: number;
    historyPageSize: number;
  };
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(
      (i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`,
    );
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  return {
    env: e.NODE_ENV,
    port: e.API_PORT ?? e.PORT ?? 4000,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    // Just the origin: browsers send it without a path, so a trailing slash in
    // the env would otherwise fail every CORS check.
    webOrigin: new URL(e.WEB_ORIGIN).origin,
    trustProxy: e.TRUST_PROXY,
    apiPublicUrl: (e.API_PUBLIC_URL ?? e.RENDER_EXTERNAL_URL ?? 'http://localhost:4000').replace(
      /\/+$/,
      '',
    ),
    demoMode: e.DEMO_MODE ?? false,
    allowedEmailDomains: e.ALLOWED_EMAIL_DOMAINS,
    otp: {
      ttlMinutes: e.OTP_TTL_MINUTES,
      maxAttempts: e.OTP_MAX_ATTEMPTS,
      resendCooldownSeconds: e.OTP_RESEND_COOLDOWN_SECONDS,
    },
    jwt: { secret: e.JWT_SECRET, accessTtlMinutes: e.ACCESS_TOKEN_TTL_MINUTES },
    hashSecret: e.AUTH_HASH_SECRET,
    refresh: { ttlDays: e.REFRESH_TOKEN_TTL_DAYS, graceSeconds: e.REFRESH_GRACE_SECONDS },
    payments: {
      provider: e.PAYMENT_PROVIDER,
      mockWebhookSecret: e.MOCK_WEBHOOK_SECRET,
      mockWebhookRetrySeconds: e.MOCK_WEBHOOK_RETRY_SECONDS,
      platformFeeBps: e.PLATFORM_FEE_BPS,
    },
    escrow: { handoverMaxAttempts: e.HANDOVER_MAX_ATTEMPTS },
    cookie: {
      name: 'refresh_token',
      secure: e.COOKIE_SECURE ?? e.NODE_ENV === 'production',
      sameSite: 'lax',
      path: e.COOKIE_PATH,
    },
    rateLimit: {
      windowSeconds: e.RATE_LIMIT_WINDOW_SECONDS,
      maxRequests: e.RATE_LIMIT_MAX_REQUESTS,
    },
    orders: {
      paymentTimeoutMinutes: e.PAYMENT_TIMEOUT_MINUTES,
      cashReservationHours: e.CASH_RESERVATION_HOURS,
      disputeWindowDays: e.DISPUTE_WINDOW_DAYS,
      sweepIntervalSeconds: e.ORDER_SWEEP_SECONDS,
    },
    uploads: { dir: e.UPLOAD_DIR, maxBytes: e.UPLOAD_MAX_BYTES },
    search: {
      trigramThreshold: e.SEARCH_TRIGRAM_THRESHOLD,
      defaultPageSize: e.SEARCH_PAGE_SIZE,
      // A hard ceiling on ?limit=, so one request cannot ask for the whole table.
      maxPageSize: 100,
    },
    smtp: { host: e.SMTP_HOST, port: e.SMTP_PORT, from: e.EMAIL_FROM },
    chat: {
      messageMaxLength: e.CHAT_MESSAGE_MAX_LENGTH,
      rateLimitMax: e.CHAT_RATE_LIMIT_MAX,
      rateLimitWindowSeconds: e.CHAT_RATE_LIMIT_WINDOW_SECONDS,
      historyPageSize: e.CHAT_HISTORY_PAGE_SIZE,
    },
  };
}
