import type { Transporter } from 'nodemailer';
import { vi } from 'vitest';

export interface SentEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Stands in for the mail server in tests: keeps what would have been sent and sends nothing. */
export class MailOutbox {
  readonly messages: SentEmail[] = [];
  /** When set, every send fails, like an unreachable mail server. */
  failing = false;

  readonly transport = {
    sendMail: async (options: SentEmail) => {
      if (this.failing) throw new Error(`550 rejected ${options.to}`);
      this.messages.push({
        to: options.to,
        subject: options.subject,
        text: options.text,
        html: options.html,
      });
      return {};
    },
  } as unknown as Transporter;

  clear(): void {
    this.messages.length = 0;
    this.failing = false;
  }

  to(address: string): SentEmail[] {
    return this.messages.filter((message) => message.to === address);
  }

  /** Waits until an email to this address with this subject has been sent (some are sent after the reply). */
  async waitFor(address: string, subjectContains: string): Promise<SentEmail> {
    return vi.waitFor(
      () => {
        const found = this.to(address).findLast((m) => m.subject.includes(subjectContains));
        if (!found) throw new Error(`No "${subjectContains}" email to ${address} yet`);
        return found;
      },
      { timeout: 5_000, interval: 25 },
    );
  }
}

/** The one-time code printed on its own line in an email: ten characters in two groups, or eight digits. */
export function codeFrom(email: SentEmail): string {
  const match = /^([A-Z0-9]{5}-[A-Z0-9]{5}|\d{8})$/m.exec(email.text);
  if (!match) throw new Error('No code found in the email');
  return match[1];
}

/**
 * What the web page does with the emailed link: reads the email and the code
 * from after the #. Also returns the part before it, to prove no secret is there.
 */
export function linkFrom(email: SentEmail): { path: string; search: string; email: string; code: string } {
  const match = /https?:\/\/\S+/.exec(email.text);
  if (!match) throw new Error('No link found in the email');
  const url = new URL(match[0]);
  const fragment = new URLSearchParams(url.hash.slice(1));
  return {
    path: url.pathname,
    search: url.search,
    email: fragment.get('email') ?? '',
    code: fragment.get('code') ?? '',
  };
}
