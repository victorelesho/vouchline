import {
  INVITATION_CODE_LIFETIME_HOURS,
  MAX_CODE_ATTEMPTS,
  PASSWORD_RESET_CODE_LIFETIME_MINUTES,
} from '../../auth/codes/one-time-code.constants.js';
import type { EmailMessage } from '../email.service.js';
import { escapeHtml } from './escape-html.js';

/** The app's primary color. Email clients ignore a site's theme, so it is written into the message; keep it equal to the web theme's starting primary. */
const BRAND_PRIMARY = '#0E6B63';

/** The web app pages the emails link to. The pages themselves are built with `vouchline-web`. */
export const ACCEPT_INVITATION_PATH = '/accept-invitation';
export const RESET_PASSWORD_PATH = '/reset-password';

interface AccountEmailInput {
  to: string;
  firstName: string;
  /** The code exactly as the person should type it. */
  displayCode: string;
  /** The web app's address, where the code is entered. */
  webOrigin: string;
}

/**
 * The link the person clicks. The email and code sit after the `#`, the
 * fragment: browsers never send it to any server, so it is not logged and is
 * not passed on to other sites. Opening the page spends nothing; only
 * submitting the form does, so link scanners cannot use the code up.
 */
export function buildCodeLink(
  webOrigin: string,
  path: string,
  input: { email: string; displayCode: string },
): string {
  const fragment = new URLSearchParams({ email: input.email, code: input.displayCode });
  return `${webOrigin}${path}#${fragment.toString()}`;
}

function layout(input: {
  firstName: string;
  paragraphs: string[];
  link: string;
  buttonLabel: string;
  displayCode: string;
  footer: string;
}): string {
  const paragraphs = input.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
  return `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;line-height:1.5;color:#1f2937">
<p>Hello ${escapeHtml(input.firstName)},</p>
${paragraphs}
<p><a href="${escapeHtml(input.link)}" style="display:inline-block;padding:10px 20px;background:${BRAND_PRIMARY};color:#ffffff;text-decoration:none;border-radius:6px">${escapeHtml(input.buttonLabel)}</a></p>
<p>If the button does not work, open the link below, or enter this code on the page:</p>
<p style="font-size:24px;letter-spacing:4px;font-weight:bold">${escapeHtml(input.displayCode)}</p>
<p style="word-break:break-all;color:#6b7280">${escapeHtml(input.link)}</p>
<p style="color:#6b7280">${escapeHtml(input.footer)}</p>
</body></html>`;
}

function build(input: {
  to: string;
  subject: string;
  firstName: string;
  lead: string;
  how: string;
  buttonLabel: string;
  link: string;
  displayCode: string;
  footer: string;
}): EmailMessage {
  return {
    to: input.to,
    subject: input.subject,
    // The code stays on a line of its own so it can be read and copied easily.
    text:
      `Hello ${input.firstName},\n\n${input.lead}\n${input.how}\n\n${input.link}\n\n` +
      `Or enter this code on the page:\n\n${input.displayCode}\n\n${input.footer}\n`,
    html: layout({
      firstName: input.firstName,
      paragraphs: [input.lead, input.how],
      link: input.link,
      buttonLabel: input.buttonLabel,
      displayCode: input.displayCode,
      footer: input.footer,
    }),
  };
}

/** R43, R52: the invitation that lets a new user set their own password. */
export function invitationEmail(input: AccountEmailInput): EmailMessage {
  return build({
    to: input.to,
    subject: 'Your Vouchline invitation',
    firstName: input.firstName,
    lead: 'You have been invited to Vouchline.',
    how: 'Use the link below to choose your password.',
    buttonLabel: 'Set your password',
    link: buildCodeLink(input.webOrigin, ACCEPT_INVITATION_PATH, {
      email: input.to,
      displayCode: input.displayCode,
    }),
    displayCode: input.displayCode,
    footer:
      `The code works once, expires in ${INVITATION_CODE_LIFETIME_HOURS} hours and allows ` +
      `${MAX_CODE_ATTEMPTS} attempts. If you were not expecting this invitation, ignore this email.`,
  });
}

/** R44, R45: the code for choosing a new password. */
export function passwordResetEmail(input: AccountEmailInput): EmailMessage {
  return build({
    to: input.to,
    subject: 'Your Vouchline password reset code',
    firstName: input.firstName,
    lead: 'We received a request to reset your Vouchline password.',
    how: 'Use the link below to choose a new password.',
    buttonLabel: 'Choose a new password',
    link: buildCodeLink(input.webOrigin, RESET_PASSWORD_PATH, {
      email: input.to,
      displayCode: input.displayCode,
    }),
    displayCode: input.displayCode,
    footer:
      `The code works once, expires in ${PASSWORD_RESET_CODE_LIFETIME_MINUTES} minutes and allows ` +
      `${MAX_CODE_ATTEMPTS} attempts. If you did not ask for this, ignore this email: your password has not changed.`,
  });
}

interface PasswordChangedInput {
  to: string;
  firstName: string;
  /** Whether the person chose a new one while signed in, or reset a forgotten one. */
  how: 'changed' | 'reset';
}

/** R48: tells the person their password changed, so a change they did not make is noticed. */
export function passwordChangedEmail(input: PasswordChangedInput): EmailMessage {
  const lead =
    input.how === 'reset'
      ? 'Your Vouchline password was reset, and you have been signed out on all devices.'
      : 'Your Vouchline password was changed, and you have been signed out on your other devices.';
  const advice = 'If you did not do this, contact Vouchline straight away.';
  return {
    to: input.to,
    subject: 'Your Vouchline password was changed',
    text: `Hello ${input.firstName},\n\n${lead}\n\n${advice}\n`,
    html: `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;line-height:1.5;color:#1f2937">
<p>Hello ${escapeHtml(input.firstName)},</p>
<p>${escapeHtml(lead)}</p>
<p style="color:#6b7280">${escapeHtml(advice)}</p>
</body></html>`,
  };
}
