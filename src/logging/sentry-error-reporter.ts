import * as Sentry from '@sentry/nestjs';
import type { ErrorReporter, ReportContext } from './error-reporter.js';
import { sanitize, scrubText } from './sanitize.js';

const FLUSH_TIMEOUT_MS = 2000;

/** The last line of defence: whatever the app forgot to clean is cleaned here before it leaves. */
export function scrubEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent {
  delete event.request;
  delete event.user;
  delete event.breadcrumbs;
  delete event.contexts?.['culture'];
  if (event.message) event.message = scrubText(event.message);
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = scrubText(exception.value);
    for (const frame of exception.stacktrace?.frames ?? []) {
      delete frame.vars;
      delete frame.pre_context;
      delete frame.post_context;
      delete frame.context_line;
    }
  }
  if (event.extra) event.extra = sanitize(event.extra) as Record<string, unknown>;
  return event;
}

/** Sentry behind our own small interface (CLAUDE.md sec. 5.4). Created only in production. */
export class SentryErrorReporter implements ErrorReporter {
  constructor(dsn: string, environment: string) {
    Sentry.init({
      dsn,
      environment,
      maxBreadcrumbs: 0,
      beforeSend: scrubEvent,
    });
  }

  captureException(error: Error, context: ReportContext): void {
    Sentry.withScope((scope) => {
      this.describe(scope, context);
      Sentry.captureException(error);
    });
  }

  captureMessage(message: string, context: ReportContext): void {
    Sentry.withScope((scope) => {
      this.describe(scope, context);
      Sentry.captureMessage(message, 'error');
    });
  }

  async flush(): Promise<void> {
    await Sentry.close(FLUSH_TIMEOUT_MS);
  }

  private describe(scope: Sentry.Scope, context: ReportContext): void {
    if (context.requestId) scope.setTag('requestId', context.requestId);
    if (context.jobId) scope.setTag('jobId', context.jobId);
    for (const [key, value] of Object.entries(context.tags ?? {})) scope.setTag(key, value);
    if (context.extra) scope.setExtras(context.extra);
  }
}
