import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import {
  IMPLICIT_TLS_PORT,
  MAIL_TRANSPORT,
  SMTP_CONNECTION_TIMEOUT_MS,
  SMTP_GREETING_TIMEOUT_MS,
  SMTP_SOCKET_TIMEOUT_MS,
} from './email.constants.js';
import { EmailService } from './email.service.js';

@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const port = config.getOrThrow<number>('SMTP_PORT');
        return createTransport({
          host: config.getOrThrow<string>('SMTP_HOST'),
          port,
          // Port 465 is TLS from the start; any other port must upgrade with
          // STARTTLS, and the connection is refused if it cannot (no plain text).
          secure: port === IMPLICIT_TLS_PORT,
          requireTLS: port !== IMPLICIT_TLS_PORT,
          auth: {
            user: config.getOrThrow<string>('SMTP_USER'),
            pass: config.getOrThrow<string>('SMTP_PASSWORD'),
          },
          connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
          greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
          socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
        });
      },
    },
    EmailService,
  ],
  exports: [EmailService],
})
export class EmailModule {}
