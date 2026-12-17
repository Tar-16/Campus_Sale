import { Redis } from 'ioredis';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { SmtpEmailSender } from './email/sender.js';
import { RedisRateLimitStore } from './lib/rateLimit.js';

// Fails fast with a readable message if the environment is misconfigured.
const config = loadConfig();
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
redis.on('error', (e: Error) => console.error('redis error:', e.message));

const app = createApp({
  config,
  db: createDb(config.databaseUrl),
  emailSender: new SmtpEmailSender(config.smtp),
  rateLimitStore: new RedisRateLimitStore(redis),
});

app.listen(config.port, () => console.log(`api listening on :${config.port}`));
