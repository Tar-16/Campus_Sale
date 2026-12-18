import { createHmac, timingSafeEqual } from 'node:crypto';

// HMAC-SHA256 over the exact bytes, hex-encoded: the same scheme Razorpay uses
// for its checkout signature and webhooks, so the verification code paths are
// realistic even with the mock.

export function sign(secret: string, data: string | Buffer): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

/** Constant-time check of a hex signature; false for anything malformed. */
export function verifySignature(
  secret: string,
  data: string | Buffer,
  signature: string | undefined,
): boolean {
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(sign(secret, data), 'hex');
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
