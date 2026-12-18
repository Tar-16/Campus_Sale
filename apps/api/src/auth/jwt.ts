import { SignJWT, jwtVerify } from 'jose';
import type { Config } from '../config.js';

export type Role = 'STUDENT' | 'ADMIN';
export interface AccessClaims {
  userId: string;
  role: Role;
}

const ISSUER = 'campus-sale-api';

export async function signAccessToken(config: Config, claims: AccessClaims): Promise<string> {
  return new SignJWT({ role: claims.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${config.jwt.accessTtlMinutes}m`)
    .sign(new TextEncoder().encode(config.jwt.secret));
}

export type VerifiedToken =
  | { ok: true; claims: AccessClaims; expiresAt: Date }
  | { ok: false; reason: 'expired' | 'invalid' };

/**
 * Verifies an access token and says why it failed. "expired" is worth telling
 * apart: the chat socket answers it with `token_expired`, which the web app
 * handles by refreshing and reconnecting rather than signing the user out.
 */
export async function verifyAccessTokenDetailed(
  config: Config,
  token: string,
): Promise<VerifiedToken> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(config.jwt.secret), {
      issuer: ISSUER,
      algorithms: ['HS256'],
    });
    const role = payload['role'];
    if (!payload.sub || (role !== 'STUDENT' && role !== 'ADMIN') || !payload.exp) {
      return { ok: false, reason: 'invalid' };
    }
    return {
      ok: true,
      claims: { userId: payload.sub, role },
      expiresAt: new Date(payload.exp * 1000),
    };
  } catch (e) {
    return {
      ok: false,
      reason: (e as { code?: string }).code === 'ERR_JWT_EXPIRED' ? 'expired' : 'invalid',
    };
  }
}

/** Returns the claims, or null if the token is invalid/expired. */
export async function verifyAccessToken(
  config: Config,
  token: string,
): Promise<AccessClaims | null> {
  const v = await verifyAccessTokenDetailed(config, token);
  return v.ok ? v.claims : null;
}
