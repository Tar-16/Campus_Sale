import type { SessionService } from '../auth/sessionService.js';
import type { Db } from '../db.js';
import { badRequest, conflict, notFound } from '../lib/httpError.js';
import { realtime } from '../realtime/bus.js';

// Admin moderation: hiding listings and banning users.
//
// Hiding is a flag next to the listing's status, not a status of its own, so an
// order already running on the listing keeps moving it (RESERVED -> SOLD or
// back to ACTIVE) and restoring it puts it back exactly where it would be.
//
// Banning cuts a user off everywhere at once:
//  * bannedAt is set, which requireAuth and the socket check on every request,
//    so a still-valid access token stops working immediately;
//  * every refresh token is revoked, so the session cannot be renewed;
//  * their open sockets are disconnected through the realtime bus;
//  * login refuses them even with a correct code.
// Their listings drop out of search and cannot be bought. Orders already
// running are left to finish (or time out) under the normal rules.

export class ModerationService {
  constructor(
    private readonly db: Db,
    private readonly sessions: SessionService,
    /** Accounts that cannot be banned: the shared ones of a public demo. */
    private readonly protectedEmails: readonly string[] = [],
  ) {}

  /** Closes every open report about a target, as acted on by `adminId`. */
  private resolveReports(where: { listingId: string } | { targetUserId: string }, adminId: string) {
    return this.db.report.updateMany({
      where: { ...where, status: 'OPEN' },
      data: { status: 'RESOLVED', resolvedAt: new Date(), resolvedById: adminId },
    });
  }

  async hideListing(listingId: string, adminId: string, reason: string) {
    const listing = await this.db.listing.findUnique({ where: { id: listingId } });
    if (!listing) throw notFound('listing_not_found');
    await this.db.listing.update({
      where: { id: listingId },
      // An already-hidden listing keeps its original timestamp.
      data: { hiddenAt: listing.hiddenAt ?? new Date(), hiddenReason: reason },
    });
    await this.resolveReports({ listingId }, adminId);
  }

  async restoreListing(listingId: string) {
    const res = await this.db.listing.updateMany({
      where: { id: listingId },
      data: { hiddenAt: null, hiddenReason: null },
    });
    if (res.count === 0) throw notFound('listing_not_found');
  }

  async banUser(userId: string, adminId: string, reason: string) {
    if (userId === adminId) throw badRequest('cannot_ban_self');
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user) throw notFound('user_not_found');
    if (user.role === 'ADMIN') throw conflict('cannot_ban_admin');
    if (this.protectedEmails.includes(user.email)) throw conflict('cannot_ban_demo_account');

    await this.db.user.update({
      where: { id: userId },
      data: { bannedAt: user.bannedAt ?? new Date(), banReason: reason },
    });
    // After the flag: a refresh racing this sees either a revoked token or the
    // ban, never a fresh session.
    await this.sessions.revokeAllForUser(userId);
    await this.resolveReports({ targetUserId: userId }, adminId);
    realtime.emit('userBanned', userId);
  }

  async unbanUser(userId: string) {
    const res = await this.db.user.updateMany({
      where: { id: userId },
      data: { bannedAt: null, banReason: null },
    });
    if (res.count === 0) throw notFound('user_not_found');
  }

  async dismissReport(reportId: string, adminId: string) {
    const res = await this.db.report.updateMany({
      where: { id: reportId, status: 'OPEN' },
      data: { status: 'DISMISSED', resolvedAt: new Date(), resolvedById: adminId },
    });
    if (res.count === 0) {
      const exists = await this.db.report.findUnique({ where: { id: reportId } });
      throw exists ? conflict('report_not_open') : notFound('report_not_found');
    }
  }
}
