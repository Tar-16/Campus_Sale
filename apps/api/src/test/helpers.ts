import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import request from 'supertest';
import { createApp } from '../app.js';
import { ChatService } from '../chat/service.js';
import { type Config, loadConfig } from '../config.js';
import { MemoryEmailSender } from '../email/sender.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { MemoryRateLimitStore } from '../lib/rateLimit.js';
import { RecordingOrderScheduler } from '../orders/timeouts.js';
import { MockGateway, RecordingWebhookDispatcher } from '../payments/mock/gateway.js';
import { MockPaymentProvider } from '../payments/mock/provider.js';
import { PaymentService } from '../payments/service.js';
import { WithDemoPhotos } from '../storage/demoPhotos.js';
import { MemoryStorage } from '../storage/memory.js';

const migrationsDir = fileURLToPath(new URL('../../prisma/migrations/', import.meta.url));

export const baseEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://unused',
  WEB_ORIGIN: 'http://localhost:5173',
  ALLOWED_EMAIL_DOMAINS: 'college.edu',
  JWT_SECRET: 'test-jwt-secret-test-jwt-secret-1234',
  AUTH_HASH_SECRET: 'test-hash-secret-test-hash-secret-12',
  OTP_RESEND_COOLDOWN_SECONDS: '60',
  MOCK_WEBHOOK_SECRET: 'test-mock-webhook-secret',
  RATE_LIMIT_MAX_REQUESTS: '1000',
};

/** In-process Postgres (PGlite) with every migration applied: no Docker needed. */
export async function createTestDb() {
  // pg_trgm must be registered with the instance before the migration that runs
  // CREATE EXTENSION, or search would be untested where it matters most.
  const pg = new PGlite({ extensions: { pg_trgm } });
  const dirs = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const d of dirs) await pg.exec(readFileSync(`${migrationsDir}${d}/migration.sql`, 'utf8'));
  const db = new PrismaClient({ adapter: new PrismaPGlite(pg) });
  return { db, close: () => pg.close() };
}

export function createTestApp(db: PrismaClient, env: Record<string, string> = {}) {
  const config: Config = loadConfig({ ...baseEnv, ...env });
  const emailSender = new MemoryEmailSender();
  const uploads = new MemoryStorage();
  const storage = new WithDemoPhotos(uploads, config.webOrigin);
  const orderScheduler = new RecordingOrderScheduler();
  const provider = new MockPaymentProvider(config.payments.mockWebhookSecret, config.webOrigin);
  const payments = new PaymentService({ db, config, provider, scheduler: orderScheduler });
  const webhooks = new RecordingWebhookDispatcher();
  const mockGateway = new MockGateway(
    config.payments.mockWebhookSecret,
    webhooks,
    config.payments.mockWebhookRetrySeconds,
  );
  const rateLimitStore = new MemoryRateLimitStore();
  const chat = new ChatService({ db, config, rateLimitStore, storage });
  const app = createApp({
    config,
    db,
    emailSender,
    storage,
    orderScheduler,
    payments,
    chat,
    mockGateway,
    rateLimitStore,
  });
  return {
    app,
    config,
    emailSender,
    storage,
    uploads,
    orderScheduler,
    provider,
    payments,
    webhooks,
    chat,
  };
}

/** A 1x1 PNG, used wherever a test needs real image bytes. */
export const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Bytes that are not any allowed image format. */
export const NOT_AN_IMAGE = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');

let counter = 0;
export const uniqueEmail = (prefix = 'user') => `${prefix}${Date.now()}${counter++}@college.edu`;

/** Value of a cookie from a response's Set-Cookie header. */
export function cookieValue(res: request.Response, name: string): string | undefined {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const line = raw.find((c) => c.startsWith(`${name}=`));
  return line?.split(';')[0]?.slice(name.length + 1) || undefined;
}

export function setCookieLine(res: request.Response, name: string): string {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  return raw.find((c) => c.startsWith(`${name}=`)) ?? '';
}

/** Full OTP login for a new or existing user; returns tokens and the response. */
export async function login(
  ctx: ReturnType<typeof createTestApp>,
  email: string,
  name = 'Test User',
) {
  await request(ctx.app).post('/auth/request-otp').send({ email }).expect(202);
  const code = ctx.emailSender.lastCodeFor(email)!;
  const res = await request(ctx.app)
    .post('/auth/verify-otp')
    .send({ email, code, name })
    .expect(200);
  return {
    res,
    accessToken: res.body.accessToken as string,
    refreshToken: cookieValue(res, ctx.config.cookie.name)!,
  };
}

/** Pretend the previous code for `email` was sent 2 minutes ago (skips the resend cooldown). */
export async function skipCooldown(db: PrismaClient, email: string) {
  await db.emailOtp.updateMany({
    where: { email },
    data: { createdAt: new Date(Date.now() - 120_000) },
  });
}

export const authHeader = (token: string) => ({ Authorization: `Bearer ${token}` });

export interface TestUser {
  accessToken: string;
  refreshToken: string;
  userId: string;
  email: string;
}

/** A signed-in user. `admin` sets the role first, so the token carries it. */
export async function signIn(
  ctx: ReturnType<typeof createTestApp>,
  db: PrismaClient,
  opts: { admin?: boolean; name?: string } = {},
): Promise<TestUser> {
  const email = uniqueEmail(opts.admin ? 'admin' : 'user');
  if (opts.admin) {
    await db.user.create({ data: { email, name: opts.name ?? 'Admin', role: 'ADMIN' } });
  }
  const session = await login(ctx, email, opts.name ?? 'Test User');
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  return {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    userId: user.id,
    email,
  };
}

/** The "Other" category seeded by the listings invariants migration. */
export const OTHER_CATEGORY_ID = '11111111-0000-4000-8000-000000000006';

export function createListing(
  db: PrismaClient,
  sellerId: string,
  opts: { cash?: boolean; title?: string } = {},
) {
  return db.listing.create({
    data: {
      sellerId,
      categoryId: OTHER_CATEGORY_ID,
      title: opts.title ?? 'Scientific calculator',
      description: 'fx-991EX, barely used',
      pricePaise: 90000,
      condition: 'LIKE_NEW',
      location: 'Library',
      cashEnabled: opts.cash ?? false,
      cashDisclaimerAcceptedAt: opts.cash ? new Date('2026-12-01T00:00:00Z') : null,
    },
  });
}

/**
 * A cash order taken all the way to `completed` through the real API: created by
 * the buyer, then the meetup confirmed by both sides.
 */
export async function completedCashOrder(
  ctx: ReturnType<typeof createTestApp>,
  db: PrismaClient,
  seller: TestUser,
  buyer: TestUser,
) {
  const listing = await createListing(db, seller.userId, { cash: true });
  const created = await request(ctx.app)
    .post('/orders')
    .set(authHeader(buyer.accessToken))
    .send({ listingId: listing.id, paymentMode: 'CASH', acceptCashDisclaimer: true })
    .expect(201);
  const orderId = created.body.order.id as string;
  for (const who of [buyer, seller]) {
    await request(ctx.app)
      .post(`/orders/${orderId}/events`)
      .set(authHeader(who.accessToken))
      .send({ event: 'confirm_meetup' })
      .expect(200);
  }
  return { orderId, listing };
}
