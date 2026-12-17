import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** HMAC-SHA256, hex. Keyed with a server secret so leaked hashes can't be brute-forced offline. */
export function hmac(secret: string, purpose: 'otp' | 'refresh', value: string): string {
  return createHmac('sha256', secret).update(`${purpose}:${value}`).digest('hex');
}

/** Constant-time comparison of two hex digests of equal length. */
export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Uniform 6-digit code from a CSPRNG (000000-999999, zero-padded). */
export function generateOtpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** 256-bit opaque token, URL-safe. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}
