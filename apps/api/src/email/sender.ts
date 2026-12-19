import nodemailer from 'nodemailer';

/** Minimal seam so the email provider (SMTP, SES, Resend, ...) can be swapped. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/** SMTP via nodemailer. Locally this talks to Mailpit (host SMTP :1026, UI :8026). */
export class SmtpEmailSender implements EmailSender {
  private readonly transport;

  constructor(private readonly opts: { host: string; port: number; from: string }) {
    this.transport = nodemailer.createTransport({
      host: opts.host,
      port: opts.port,
      secure: false,
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.opts.from, ...message });
  }
}

/** Demo mode: the API refuses to issue codes, so reaching this is a bug. */
export class DisabledEmailSender implements EmailSender {
  async send(): Promise<void> {
    throw new Error('email is disabled in demo mode');
  }
}

/** Test double: remembers what would have been sent. */
export class MemoryEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }

  /** The 6-digit code in the most recent email to `to`. */
  lastCodeFor(to: string): string | undefined {
    const m = [...this.sent].reverse().find((s) => s.to === to);
    return m?.text.match(/\b(\d{6})\b/)?.[1];
  }
}
