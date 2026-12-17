import { resolve } from 'node:path';
import { Redis } from 'ioredis';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { SmtpEmailSender } from './email/sender.js';
import { RedisRateLimitStore } from './lib/rateLimit.js';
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

const app = createApp({
  config,
  db: createDb(config.databaseUrl),
  emailSender: new SmtpEmailSender(config.smtp),
  rateLimitStore: new RedisRateLimitStore(redis),
  storage: new LocalDiskStorage(uploadsDir, `${config.apiPublicUrl}${UPLOADS_URL_PREFIX}`),
  serveUploadsFrom: { urlPrefix: UPLOADS_URL_PREFIX, directory: uploadsDir },
});

app.listen(config.port, () => console.log(`api listening on :${config.port}`));
