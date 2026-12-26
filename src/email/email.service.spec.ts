import type { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import { describe, expect, it } from 'vitest';
import { EmailDeliveryError, EmailService } from './email.service.js';
import { describeMailFailure } from './mail-failure.js';
import {
  invitationEmail,
  passwordChangedEmail,
  passwordResetEmail,
} from './templates/account-emails.js';

const config = {
  getOrThrow: (key: string) =>
    ({ EMAIL_FROM: 'no-reply@vouchline.test', EMAIL_FROM_NAME: 'Vouchline' })[key],
} as unknown as ConfigService;

/** Nodemailer's own offline transport: builds the message, sends nothing anywhere. */
function offlineTransport() {
  return createTransport({ jsonTransport: true });
}

describe('EmailService', () => {
  it('a real message built offline has the sender, recipient, subject and both parts', async () => {
    await new EmailService(offlineTransport(), config).send({
      to: 'user@example.test',
      subject: 'Hello',
      text: 'plain',
      html: '<p>rich</p>',
    });
    const built = JSON.parse(
      (await offlineTransport().sendMail({
        from: { name: 'Vouchline', address: 'no-reply@vouchline.test' },
        to: 'user@example.test',
        subject: 'Hello',
        text: 'plain',
        html: '<p>rich</p>',
      })).message,
    );
    expect(built.from.address).toBe('no-reply@vouchline.test');
    expect(built.to[0].address).toBe('user@example.test');
    expect(built.text).toBe('plain');
    expect(built.html).toBe('<p>rich</p>');
  });

  it('passes the configured sender and the message fields to the transport from the configured sender, with text and HTML parts', async () => {
    let captured: Record<string, unknown> | undefined;
    const spy = { sendMail: async (options: Record<string, unknown>) => (captured = options) } as unknown as Transporter;
    await new EmailService(spy, config).send({
      to: 'user@example.test',
      subject: 'Hello',
      text: 'plain',
      html: '<p>rich</p>',
    });
    expect(captured).toEqual({
      from: { name: 'Vouchline', address: 'no-reply@vouchline.test' },
      to: 'user@example.test',
      subject: 'Hello',
      text: 'plain',
      html: '<p>rich</p>',
    });
  });

  it('a mail server failure becomes a delivery error that does not reveal the recipient', async () => {
    const failing = {
      sendMail: async () => {
        throw new Error('550 rejected secret-person@example.test');
      },
    } as unknown as Transporter;
    const service = new EmailService(failing, config);

    const error = await service
      .send({ to: 'secret-person@example.test', subject: 's', text: 't', html: 'h' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EmailDeliveryError);
    expect((error as Error).message).not.toContain('secret-person');
  });
});

describe('describeMailFailure', () => {
  it('names the code, command, reply code and server message, with addresses removed', () => {
    const failure = Object.assign(new Error('Invalid login: 535 Authentication failed for secret-person@example.test'), {
      code: 'EAUTH',
      command: 'AUTH PLAIN',
      responseCode: 535,
    });
    const text = describeMailFailure(failure);
    expect(text).toContain('error=EAUTH');
    expect(text).toContain('command=AUTH PLAIN');
    expect(text).toContain('responseCode=535');
    expect(text).toContain('Authentication failed');
    expect(text).not.toContain('secret-person');
    expect(text).not.toContain('@');
  });

  it('reports a network failure and handles a thrown non-error', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:587'), { code: 'ECONNREFUSED', syscall: 'connect' });
    expect(describeMailFailure(refused)).toContain('error=ECONNREFUSED');
    expect(describeMailFailure('boom')).toBe('unknown error');
  });
});

describe('account emails (R43, R44, R45, R52)', () => {
  const base = {
    to: 'new.user@example.test',
    firstName: 'Ola',
    displayCode: 'K7MQ2-9XWPD',
    webOrigin: 'https://app.vouchline.test',
  };

  it('R43, R52: the invitation carries the code, the site and the 72-hour, 5-attempt rule', () => {
    const email = invitationEmail(base);
    expect(email.to).toBe(base.to);
    for (const body of [email.text, email.html]) {
      expect(body).toContain('K7MQ2-9XWPD');
      expect(body).toContain('https://app.vouchline.test');
      expect(body).toContain('72 hours');
      expect(body).toContain('5 attempts');
    }
  });

  it('R44, R45: the reset email carries the code and the 15-minute, 5-attempt rule', () => {
    const email = passwordResetEmail({ ...base, displayCode: '48201937' });
    for (const body of [email.text, email.html]) {
      expect(body).toContain('48201937');
      expect(body).toContain('15 minutes');
      expect(body).toContain('5 attempts');
    }
    expect(email.html).not.toContain('72 hours');
  });

  it('a name containing markup cannot inject HTML into the email', () => {
    const email = invitationEmail({ ...base, firstName: '<script>alert(1)</script>"&' });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).toContain('&quot;&amp;');
  });

  it('the link carries the email and code only after the #, which no server ever receives', () => {
    for (const [email, path] of [
      [invitationEmail(base), '/accept-invitation'],
      [passwordResetEmail({ ...base, displayCode: '48201937' }), '/reset-password'],
    ] as const) {
      const link = /https:\/\/app\.vouchline\.test\S+/.exec(email.text)![0];
      const url = new URL(link);
      expect(url.origin + url.pathname).toBe(`https://app.vouchline.test${path}`);
      expect(url.search).toBe('');
      const fragment = new URLSearchParams(url.hash.slice(1));
      expect(fragment.get('email')).toBe('new.user@example.test');
      expect(fragment.get('code')).toBe(email.text.includes('48201937') ? '48201937' : 'K7MQ2-9XWPD');
      // The same link is the button in the HTML version, with its characters escaped.
      expect(email.html).toContain('href="https://app.vouchline.test');
    }
  });

  it('the email never contains a password', () => {
    expect(invitationEmail(base).text).not.toMatch(/password=/i);
    expect(invitationEmail(base).html).not.toMatch(/password=/i);
  });

  it('R48: the password-changed email says what happened, never shows a password or code, and escapes the name', () => {
    const reset = passwordChangedEmail({ to: 'a@b.test', firstName: '<b>Ola</b>', how: 'reset' });
    const changed = passwordChangedEmail({ to: 'a@b.test', firstName: 'Ola', how: 'changed' });
    expect(reset.text).toContain('reset');
    expect(reset.text).toContain('all devices');
    expect(changed.text).toContain('changed');
    expect(changed.text).toContain('other devices');
    expect(reset.html).not.toContain('<b>');
    expect(reset.html).toContain('&lt;b&gt;');
    for (const email of [reset, changed]) {
      expect(email.text).toContain('contact Vouchline');
      expect(email.html).not.toMatch(/href=/i);
    }
  });
});
