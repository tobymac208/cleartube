import { createTransport } from "nodemailer";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  readonly name: string;
  send(message: MailMessage): Promise<void>;
}

/** Sends through any SMTP provider (Postmark, Resend, SES, Mailgun, ...). */
export class SmtpMailer implements Mailer {
  readonly name = "smtp";
  private readonly transport;

  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = createTransport(smtpUrl);
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}

/**
 * Production without SMTP: drop emails. Only the subject is logged, never the
 * recipient or body, because bodies carry account-recovery links and anyone
 * with log access could use them to take over an account.
 */
export class SuppressingMailer implements Mailer {
  readonly name = "suppressed";

  constructor(private readonly log: (msg: string) => void = console.error) {}

  send(message: MailMessage): Promise<void> {
    this.log(`Email not sent (SMTP_URL is not configured): "${message.subject}"`);
    return Promise.resolve();
  }
}

/**
 * Pick the mailer for a configuration. The console mailer prints links, so it is
 * only ever used outside production.
 */
export function createMailer(config: {
  smtpUrl: string | undefined;
  mailFrom: string;
  isProduction: boolean;
}): Mailer {
  if (config.smtpUrl) return new SmtpMailer(config.smtpUrl, config.mailFrom);
  return config.isProduction ? new SuppressingMailer() : new ConsoleMailer();
}

/** Development only: print emails (including their links) to the server log instead of sending. */
export class ConsoleMailer implements Mailer {
  readonly name = "console";

  send(message: MailMessage): Promise<void> {
    console.log(
      `\n📧 Email to ${message.to}\n   Subject: ${message.subject}\n\n${message.text
        .split("\n")
        .map((l) => `   ${l}`)
        .join("\n")}\n`,
    );
    return Promise.resolve();
  }
}

/** Tests: keep sent emails in memory. Messages are recorded synchronously. */
export class MemoryMailer implements Mailer {
  readonly name = "memory";
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  /** The most recent email to an address. */
  lastTo(to: string): MailMessage | undefined {
    return this.sent.findLast((m) => m.to === to);
  }

  /** Extract the token from the link in the most recent email to an address. */
  tokenFor(to: string): string | undefined {
    return /[?&]token=([\w-]+)/.exec(this.lastTo(to)?.text ?? "")?.[1];
  }
}
