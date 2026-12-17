import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { generateRefreshToken, hmac } from './crypto.js';
import { AuthError } from './errors.js';
import { signAccessToken } from './jwt.js';

interface SessionUser {
  id: string;
  role: 'STUDENT' | 'ADMIN';
}

export interface Session {
  accessToken: string;
  refreshToken: string; // raw; only ever sent in the httpOnly cookie
}

export class SessionService {
  constructor(
    private readonly db: Db,
    private readonly config: Config,
  ) {}

  private hash(raw: string) {
    return hmac(this.config.hashSecret, 'refresh', raw);
  }

  private refreshExpiry() {
    return new Date(Date.now() + this.config.refresh.ttlDays * 86_400_000);
  }

  /** Start a new session (login). */
  async issue(user: SessionUser): Promise<Session> {
    const refreshToken = generateRefreshToken();
    await this.db.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hash(refreshToken),
        expiresAt: this.refreshExpiry(),
      },
    });
    const accessToken = await signAccessToken(this.config, { userId: user.id, role: user.role });
    return { accessToken, refreshToken };
  }

  /**
   * Rotate: the presented token is revoked and replaced by a fresh one.
   * Presenting an already-revoked token means it leaked or was replayed, so every
   * token the user holds is revoked and they must log in again.
   */
  async rotate(rawToken: string) {
    const row = await this.db.refreshToken.findUnique({
      where: { tokenHash: this.hash(rawToken) },
      include: { user: true },
    });
    if (!row) throw new AuthError('refresh_invalid', 401);

    if (row.revokedAt) {
      await this.revokeAllForUser(row.userId);
      throw new AuthError('refresh_reused', 401);
    }
    if (row.expiresAt.getTime() <= Date.now()) throw new AuthError('refresh_invalid', 401);

    const newToken = generateRefreshToken();
    const newId = crypto.randomUUID();
    const claimed = await this.db.$transaction(async (tx) => {
      // Atomic claim: only one concurrent request can revoke this token.
      const res = await tx.refreshToken.updateMany({
        where: { id: row.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (res.count === 0) return false;
      await tx.refreshToken.create({
        data: {
          id: newId,
          userId: row.userId,
          tokenHash: this.hash(newToken),
          expiresAt: this.refreshExpiry(),
        },
      });
      await tx.refreshToken.update({ where: { id: row.id }, data: { replacedById: newId } });
      return true;
    });
    if (!claimed) {
      await this.revokeAllForUser(row.userId); // lost the race => treat as reuse
      throw new AuthError('refresh_reused', 401);
    }

    const accessToken = await signAccessToken(this.config, {
      userId: row.user.id,
      role: row.user.role,
    });
    return { accessToken, refreshToken: newToken, user: row.user };
  }

  /** Logout: revoke just the presented token (idempotent). */
  async revoke(rawToken: string): Promise<void> {
    await this.db.refreshToken.updateMany({
      where: { tokenHash: this.hash(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
