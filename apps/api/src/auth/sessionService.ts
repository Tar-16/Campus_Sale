import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { generateRefreshToken, hmac, openForToken, sealForToken } from './crypto.js';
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
   * If `rawToken` was rotated moments ago and its grace window is still open,
   * hand back the SAME replacement it was rotated into.
   *
   * A client that fires two refreshes at once, or retries one whose response was
   * lost, would otherwise present a token we have already revoked and be treated
   * as an attacker. The replacement is stored sealed under a key derived from
   * the raw token (see sealForToken), so only the holder of the cookie can open
   * it: the row itself keeps no usable token.
   */
  private openGrace(
    row: { graceToken: string | null; graceUntil: Date | null },
    rawToken: string,
  ): string | null {
    if (!row.graceToken || !row.graceUntil) return null;
    if (row.graceUntil.getTime() <= Date.now()) return null;
    return openForToken(this.config.hashSecret, rawToken, row.graceToken);
  }

  /**
   * Rotate: the presented token is revoked and replaced by a fresh one.
   * Presenting an already-revoked token means it leaked or was replayed, so every
   * token the user holds is revoked and they must log in again -- unless the
   * grace window above explains it as a duplicate or retried request.
   */
  async rotate(rawToken: string) {
    const tokenHash = this.hash(rawToken);
    const row = await this.db.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!row) throw new AuthError('refresh_invalid', 401);
    // Banning revokes every token, but a ban that lands between that revoke and
    // a grace-window hand-back must not leave a way in either.
    if (row.user.bannedAt) {
      await this.revokeAllForUser(row.userId);
      throw new AuthError('account_banned', 403);
    }

    const accessFor = (user: SessionUser) =>
      signAccessToken(this.config, { userId: user.id, role: user.role });

    if (row.revokedAt) {
      const replacement = this.openGrace(row, rawToken);
      if (replacement) {
        return {
          accessToken: await accessFor(row.user),
          refreshToken: replacement,
          user: row.user,
        };
      }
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
      // The link and the sealed replacement are written together, AFTER the
      // replacement row exists: a CHECK rejects a grace blob on a token that has
      // no successor yet (see the refresh-grace invariants migration).
      await tx.refreshToken.update({
        where: { id: row.id },
        data: {
          replacedById: newId,
          graceToken: sealForToken(this.config.hashSecret, rawToken, newToken),
          graceUntil: new Date(Date.now() + this.config.refresh.graceSeconds * 1000),
        },
      });
      return true;
    });

    if (!claimed) {
      // Another request revoked it first. That request has sealed its own
      // replacement, so re-read the row and follow the grace path rather than
      // punishing a client that merely raced with itself.
      const fresh = await this.db.refreshToken.findUnique({ where: { tokenHash } });
      const replacement = fresh && this.openGrace(fresh, rawToken);
      if (replacement) {
        return {
          accessToken: await accessFor(row.user),
          refreshToken: replacement,
          user: row.user,
        };
      }
      await this.revokeAllForUser(row.userId);
      throw new AuthError('refresh_reused', 401);
    }

    return { accessToken: await accessFor(row.user), refreshToken: newToken, user: row.user };
  }

  /** Logout: revoke just the presented token (idempotent). */
  async revoke(rawToken: string): Promise<void> {
    await this.db.refreshToken.updateMany({
      where: { tokenHash: this.hash(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Revoke every live token the user holds, and close any open grace window so a
   * sealed replacement cannot be handed out after a logout-everywhere or a
   * detected replay.
   */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.db.$transaction([
      this.db.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      // Scrub every sealed blob, open window or not: after a replay or a
      // logout-everywhere there is nothing left to hand back, and no stale
      // ciphertext sits in the table.
      this.db.refreshToken.updateMany({
        where: { userId, graceToken: { not: null } },
        data: { graceToken: null, graceUntil: null },
      }),
    ]);
  }
}
