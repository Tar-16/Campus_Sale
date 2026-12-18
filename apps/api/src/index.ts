import { resolve } from 'node:path';
import { Redis } from 'ioredis';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { SmtpEmailSender } from './email/sender.js';
import { RedisRateLimitStore } from './lib/rateLimit.js';
import { startOrderJobs } from './orders/queue.js';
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
const orderJobs = await startOrderJobs(
  { db, config },
  new Redis(config.redisUrl, { maxRetriesPerRequest: null }),
);

const app = createApp({
  config,
  db,
  emailSender: new SmtpEmailSender(config.smtp),
  rateLimitStore: new RedisRateLimitStore(redis),
  storage: new LocalDiskStorage(uploadsDir, `${config.apiPublicUrl}${UPLOADS_URL_PREFIX}`),
  orderScheduler: orderJobs.scheduler,
  serveUploadsFrom: { urlPrefix: UPLOADS_URL_PREFIX, directory: uploadsDir },
});

const server = app.listen(config.port, () => console.log(`api listening on :${config.port}`));

// Let in-flight jobs finish instead of leaving them locked until they stall.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close();
    void orderJobs.close().finally(() => process.exit(0));
  });
}
