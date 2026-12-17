import { z } from 'zod';

// All configuration comes from environment variables and is validated ONCE at
// startup (loadConfig throws with a readable message), so a bad deploy fails
// fast instead of failing on the first login.

const csv = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

  // Browser origin allowed to call the API with cookies (CORS + credentials).
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),

  // Only emails at these domains may sign in, e.g. "college.edu,cs.college.edu".
  ALLOWED_EMAIL_DOMAINS: z
    .string()
    .transform(csv)
    .pipe(z.array(z.string().min(3)).min(1, 'ALLOWED_EMAIL_DOMAINS must list at least one domain')),

  OTP_TTL_MINUTES: z.coerce.number().int().positive().default(10),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().nonnegative().default(60),

  // Signs access tokens (JWT, HS256).
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  // Keys the HMAC used to hash OTP codes and refresh tokens before storage.
  // Separate from JWT_SECRET so each secret has one purpose.
  AUTH_HASH_SECRET: z.string().min(32, 'AUTH_HASH_SECRET must be at least 32 characters'),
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
  MOCK_WEBHOOK_SECRET: z.string().min(16, 'MOCK_WEBHOOK_SECRET must be at least 16 characters'),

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
  allowedEmailDomains: string[];
  otp: { ttlMinutes: number; maxAttempts: number; resendCooldownSeconds: number };
  jwt: { secret: string; accessTtlMinutes: number };
  hashSecret: string;
  refresh: { ttlDays: number; graceSeconds: number };
  payments: { provider: 'mock' | 'razorpay'; mockWebhookSecret: string };
  cookie: {
    name: string;
    /**
     * Secure is on ONLY in production. Safari refuses Secure cookies on
     * http://localhost, which would break local login. Controlled by NODE_ENV.
     */
    secure: boolean;
    sameSite: 'lax';
  };
  rateLimit: { windowSeconds: number; maxRequests: number };
  smtp: { host: string; port: number; from: string };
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
    port: e.API_PORT,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    webOrigin: e.WEB_ORIGIN,
    allowedEmailDomains: e.ALLOWED_EMAIL_DOMAINS,
    otp: {
      ttlMinutes: e.OTP_TTL_MINUTES,
      maxAttempts: e.OTP_MAX_ATTEMPTS,
      resendCooldownSeconds: e.OTP_RESEND_COOLDOWN_SECONDS,
    },
    jwt: { secret: e.JWT_SECRET, accessTtlMinutes: e.ACCESS_TOKEN_TTL_MINUTES },
    hashSecret: e.AUTH_HASH_SECRET,
    refresh: { ttlDays: e.REFRESH_TOKEN_TTL_DAYS, graceSeconds: e.REFRESH_GRACE_SECONDS },
    payments: { provider: e.PAYMENT_PROVIDER, mockWebhookSecret: e.MOCK_WEBHOOK_SECRET },
    cookie: { name: 'refresh_token', secure: e.NODE_ENV === 'production', sameSite: 'lax' },
    rateLimit: {
      windowSeconds: e.RATE_LIMIT_WINDOW_SECONDS,
      maxRequests: e.RATE_LIMIT_MAX_REQUESTS,
    },
    smtp: { host: e.SMTP_HOST, port: e.SMTP_PORT, from: e.EMAIL_FROM },
  };
}
