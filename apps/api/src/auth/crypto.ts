import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

/** HMAC-SHA256, hex. Keyed with a server secret so leaked hashes can't be brute-forced offline. */
export function hmac(
  secret: string,
  purpose: 'otp' | 'refresh' | 'handover',
  value: string,
): string {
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

// --- Sealing a value so that only the holder of a given token can read it -----
//
// Used for the refresh-token grace window: the replacement token is stored
// encrypted under a key derived from the token being replaced. The database row
// holds only a one-way hash of that token, so a database dump alone cannot
// derive the key and the sealed replacement stays unreadable. The client, which
// does hold the raw token, can open it.

const KEY_INFO = 'refresh-grace-v1';

function deriveKey(secret: string, rawToken: string): Buffer {
  // The raw token is the key material; the server secret is the salt, so both
  // the cookie and the server's configuration are needed to open a seal.
  return Buffer.from(hkdfSync('sha256', rawToken, secret, KEY_INFO, 32));
}

/** Encrypt `plaintext` so it can only be opened with the same raw token. */
export function sealForToken(secret: string, rawToken: string, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret, rawToken), iv);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [iv, body, cipher.getAuthTag()].map((b) => b.toString('base64url')).join('.');
}

/** Reverse of sealForToken. Returns null for anything that does not open cleanly. */
export function openForToken(secret: string, rawToken: string, sealed: string): string | null {
  try {
    const [iv, body, tag] = sealed.split('.').map((p) => Buffer.from(p, 'base64url'));
    if (!iv || !body || !tag) return null;
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret, rawToken), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    // Wrong token, tampered ciphertext or malformed input: all indistinguishable
    // to the caller on purpose.
    return null;
  }
}
