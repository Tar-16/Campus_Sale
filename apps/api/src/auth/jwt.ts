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

/** Returns the claims, or null if the token is invalid/expired. */
export async function verifyAccessToken(
  config: Config,
  token: string,
): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(config.jwt.secret), {
      issuer: ISSUER,
      algorithms: ['HS256'],
    });
    const role = payload['role'];
    if (!payload.sub || (role !== 'STUDENT' && role !== 'ADMIN')) return null;
    return { userId: payload.sub, role };
  } catch {
    return null;
  }
}
