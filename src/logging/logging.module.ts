import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { AppEnvironment, type EnvironmentVariables } from '../config/env.validation.js';
import { AllExceptionsFilter } from './all-exceptions.filter.js';
import { AppLogger, writeToProcessOutput } from './app-logger.service.js';
import { type ErrorReporter, NoopErrorReporter } from './error-reporter.js';
import { ERROR_REPORTER, LOG_SINK } from './logging.constants.js';
import { SentryErrorReporter } from './sentry-error-reporter.js';

@Global()
@Module({
  providers: [
    { provide: LOG_SINK, useValue: writeToProcessOutput },
    {
      provide: ERROR_REPORTER,
      inject: [ConfigService],
      // Sentry is used in production only (backend.md 6.4); the DSN is still validated everywhere.
      useFactory: (config: ConfigService<EnvironmentVariables, true>): ErrorReporter =>
        config.get('APP_ENV', { infer: true }) === AppEnvironment.Production
          ? new SentryErrorReporter(config.get('SENTRY_DSN', { infer: true }), 'production')
          : new NoopErrorReporter(),
    },
    AppLogger,
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
  exports: [AppLogger, ERROR_REPORTER],
})
export class LoggingModule implements OnApplicationShutdown {
  constructor(@Inject(AppLogger) private readonly logger: AppLogger) {}

  /** Sends any error still waiting before the process ends. */
  async onApplicationShutdown(): Promise<void> {
    await this.logger.flush();
  }
}
