import { resolve } from 'node:path';
import { Redis } from 'ioredis';
import { createApp } from './app.js';
import { ChatService } from './chat/service.js';
import { attachChatSocket } from './chat/socket.js';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { DisabledEmailSender, SmtpEmailSender } from './email/sender.js';
import { RedisRateLimitStore } from './lib/rateLimit.js';
import { startOrderJobs } from './orders/queue.js';
import { HttpWebhookDispatcher, MockGateway } from './payments/mock/gateway.js';
import { createPaymentProvider } from './payments/provider.js';
import { PaymentService } from './payments/service.js';
import { WithDemoPhotos } from './storage/demoPhotos.js';
import { LocalDiskStorage } from './storage/localDisk.js';

// Fails fast with a readable message if the environment is misconfigured.
const config = loadConfig();
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
redis.on('error', (e: Error) => console.error('redis error:', e.message));

// A relative UPLOAD_DIR is resolved against the working directory, which the
// npm scripts always set to apps/api — so dev, build and the seed script agree
// on one location. Deployments that start the process elsewhere set an absolute
// path instead.
const uploadsDir = resolve(process.cwd(), config.uploads.dir);
const UPLOADS_URL_PREFIX = '/uploads';

const db = createDb(config.databaseUrl);

// Order timeouts run in this process. BullMQ needs its own connection: blocking
// commands with no retry cap, unlike the rate limiter's fail-fast client above.
// The sweep also retries provider refunds that failed; the PaymentService it
// needs is built just below, once the scheduler exists.
const late: { payments?: PaymentService } = {};
const orderJobs = await startOrderJobs(
  { db, config },
  new Redis(config.redisUrl, { maxRetriesPerRequest: null }),
  () => late.payments?.processRefunds() ?? Promise.resolve(null),
);
const payments = new PaymentService({
  db,
  config,
  provider: createPaymentProvider(config),
  scheduler: orderJobs.scheduler,
});
late.payments = payments;

// The mock provider's fake side posts its webhooks back to this API over HTTP,
// exactly as a real provider would.
const mockGateway =
  config.payments.provider === 'mock'
    ? new MockGateway(
        config.payments.mockWebhookSecret,
        new HttpWebhookDispatcher(`${config.apiPublicUrl}/webhooks/payments`),
        config.payments.mockWebhookRetrySeconds,
      )
    : undefined;

const rateLimitStore = new RedisRateLimitStore(redis);
const storage = new WithDemoPhotos(
  new LocalDiskStorage(uploadsDir, `${config.apiPublicUrl}${UPLOADS_URL_PREFIX}`),
  config.webOrigin,
);
const chat = new ChatService({ db, config, rateLimitStore, storage });

const app = createApp({
  config,
  db,
  emailSender: config.demoMode ? new DisabledEmailSender() : new SmtpEmailSender(config.smtp),
  rateLimitStore,
  storage,
  orderScheduler: orderJobs.scheduler,
  payments,
  chat,
  mockGateway,
  serveUploadsFrom: { urlPrefix: UPLOADS_URL_PREFIX, directory: uploadsDir },
});

const server = app.listen(config.port, () => console.log(`api listening on :${config.port}`));
// Socket.IO shares the HTTP server (and so the port) with the REST API.
const sockets = attachChatSocket(server, { config, db, chat });

// Let in-flight jobs finish instead of leaving them locked until they stall.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    // Closes the sockets and the HTTP server they share.
    void sockets
      .close()
      .then(() => orderJobs.close())
      .finally(() => process.exit(0));
  });
}
