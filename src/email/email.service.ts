import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Transporter } from 'nodemailer';
import { MAIL_TRANSPORT } from './email.constants.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Raised when an email could not be handed to the mail server. It carries no
 * recipient, subject or body, so it is safe to log.
 */
export class EmailDeliveryError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('The email could not be sent.', options);
    this.name = 'EmailDeliveryError';
  }
}

/**
 * Sends email through the configured SMTP provider (Nodemailer is the engine,
 * the provider is only its transport; CLAUDE.md sec. 5.3).
 *
 * Callers send AFTER their database transaction commits, never inside it
 * (backend.md 6.8), and decide what a failure means for their flow.
 */
@Injectable()
export class EmailService {
  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: Transporter,
    private readonly config: ConfigService,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    try {
      await this.transport.sendMail({
        from: {
          name: this.config.getOrThrow<string>('EMAIL_FROM_NAME'),
          address: this.config.getOrThrow<string>('EMAIL_FROM'),
        },
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    } catch (cause) {
      // The original error can name the recipient; keep it as the cause only.
      throw new EmailDeliveryError({ cause });
    }
  }
}
