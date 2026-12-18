import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { EmailSender } from '../email/sender.js';
import { Prisma } from '../generated/prisma/client.js';
import { generateOtpCode, hmac, safeEqualHex } from './crypto.js';
import { AuthError } from './errors.js';

export class OtpService {
  constructor(
    private readonly db: Db,
    private readonly config: Config,
    private readonly mailer: EmailSender,
  ) {}

  /**
   * Send a login code. Deliberately never looks at the users table, so the
   * response is identical whether or not the account exists.
   */
  async requestOtp(email: string): Promise<void> {
    const domain = email.slice(email.lastIndexOf('@') + 1);
    if (!this.config.allowedEmailDomains.includes(domain)) {
      throw new AuthError('email_domain_not_allowed', 400);
    }

    const { resendCooldownSeconds, ttlMinutes } = this.config.otp;
    const latest = await this.db.emailOtp.findFirst({
      where: { email },
      orderBy: { createdAt: 'desc' },
    });
    if (latest) {
      const waitMs = latest.createdAt.getTime() + resendCooldownSeconds * 1000 - Date.now();
      if (waitMs > 0) {
        throw new AuthError('resend_cooldown', 429, {
          retryAfterSeconds: Math.ceil(waitMs / 1000),
        });
      }
    }

    const code = generateOtpCode();
    const now = new Date();
    const [, otp] = await this.db.$transaction([
      // Only the newest code is valid: supersede any older unused ones.
      this.db.emailOtp.updateMany({
        where: { email, consumedAt: null },
        data: { consumedAt: now },
      }),
      this.db.emailOtp.create({
        data: {
          email,
          codeHash: hmac(this.config.hashSecret, 'otp', `${email}:${code}`),
          expiresAt: new Date(now.getTime() + ttlMinutes * 60_000),
        },
      }),
    ]);

    try {
      await this.mailer.send({
        to: email,
        subject: 'Your Campus Sale login code',
        text: `Your login code is ${code}\n\nIt expires in ${ttlMinutes} minutes. If you did not request it, ignore this email.`,
      });
    } catch (err) {
      // Don't leave an unusable code that would also block an immediate retry.
      await this.db.emailOtp.delete({ where: { id: otp.id } });
      console.error('failed to send OTP email:', (err as Error).message);
      throw new AuthError('email_send_failed', 502);
    }
  }

  /** Verify a code and return the user (created on first login). */
  async verifyOtp(email: string, code: string, name?: string) {
    const { maxAttempts } = this.config.otp;
    const otp = await this.db.emailOtp.findFirst({
      where: { email, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) throw new AuthError('otp_invalid', 401);
    if (otp.expiresAt.getTime() <= Date.now()) throw new AuthError('otp_expired', 400);
    if (otp.attempts >= maxAttempts) throw new AuthError('too_many_attempts', 429);

    // Count the attempt BEFORE comparing, atomically, so parallel guesses can't
    // exceed the limit.
    const counted = await this.db.emailOtp.updateMany({
      where: { id: otp.id, consumedAt: null, attempts: { lt: maxAttempts } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count === 0) throw new AuthError('too_many_attempts', 429);

    const expected = hmac(this.config.hashSecret, 'otp', `${email}:${code}`);
    if (!safeEqualHex(expected, otp.codeHash)) throw new AuthError('otp_invalid', 401);

    let user = await this.db.user.findUnique({ where: { email } });
    // A correct code does not get a banned user back in.
    if (user?.bannedAt) throw new AuthError('account_banned', 403);
    const trimmedName = name?.trim();
    if (!user && !trimmedName) {
      // Correct code but we need a name: don't burn the code or the attempt.
      await this.db.emailOtp.update({
        where: { id: otp.id },
        data: { attempts: { decrement: 1 } },
      });
      throw new AuthError('name_required', 400);
    }

    const consumed = await this.db.emailOtp.updateMany({
      where: { id: otp.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count === 0) throw new AuthError('otp_invalid', 401); // lost a race: already used

    if (!user) {
      try {
        user = await this.db.user.create({ data: { email, name: trimmedName! } });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          user = await this.db.user.findUniqueOrThrow({ where: { email } }); // created concurrently
        } else {
          throw err;
        }
      }
    }
    return user;
  }
}
