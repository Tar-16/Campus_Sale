import type { RequestHandler } from 'express';
import type { Redis } from 'ioredis';

/** Counts hits per key in a fixed window. Swappable: Redis in prod, memory in tests. */
export interface RateLimitStore {
  /** Increment and return the hit count for `key` in the current window. */
  hit(key: string, windowSeconds: number): Promise<number>;
}

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: Redis) {}

  async hit(key: string, windowSeconds: number): Promise<number> {
    const k = `rl:${key}`;
    const n = await this.redis.incr(k);
    if (n === 1) await this.redis.expire(k, windowSeconds);
    return n;
  }
}

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly hits = new Map<string, { n: number; resetAt: number }>();

  async hit(key: string, windowSeconds: number): Promise<number> {
    const now = Date.now();
    const cur = this.hits.get(key);
    if (!cur || cur.resetAt <= now) {
      this.hits.set(key, { n: 1, resetAt: now + windowSeconds * 1000 });
      return 1;
    }
    cur.n += 1;
    return cur.n;
  }
}

/**
 * Per-IP fixed-window limiter. If the store (Redis) is down it FAILS OPEN and
 * logs: the per-code attempt counter and resend cooldown in Postgres still cap
 * guessing, and an auth outage because of a cache outage is worse.
 */
export function rateLimit(opts: {
  store: RateLimitStore;
  windowSeconds: number;
  max: number;
  name: string;
}): RequestHandler {
  return async (req, res, next) => {
    try {
      const n = await opts.store.hit(`${opts.name}:${req.ip ?? 'unknown'}`, opts.windowSeconds);
      if (n > opts.max) {
        // Once per window. It is how to check TRUST_PROXY on a new host: the
        // address should be the visitor's, not a proxy's (docs/DEPLOY.md).
        if (n === opts.max + 1) {
          const forwarded = req.headers['x-forwarded-for'] ?? 'none';
          console.warn(
            `rate limit "${opts.name}" reached by ${req.ip} (X-Forwarded-For: ${String(forwarded)})`,
          );
        }
        res.setHeader('Retry-After', String(opts.windowSeconds));
        res.status(429).json({ error: 'rate_limited' });
        return;
      }
    } catch (err) {
      console.error('rate limiter unavailable, failing open:', (err as Error).message);
    }
    next();
  };
}
