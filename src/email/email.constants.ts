/** Injection token for the Nodemailer transport (replaced by an offline one in tests). */
export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

/** SMTP port that uses TLS from the first byte; every other port must upgrade with STARTTLS. */
export const IMPLICIT_TLS_PORT = 465;

export const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
export const SMTP_GREETING_TIMEOUT_MS = 10_000;
export const SMTP_SOCKET_TIMEOUT_MS = 20_000;
