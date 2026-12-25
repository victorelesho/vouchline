/** What travels with a report, so one flow can be followed across logs and Sentry. */
export interface ReportContext {
  requestId?: string;
  jobId?: string;
  tags?: Record<string, string>;
  /** Already sanitized by the caller. */
  extra?: Record<string, unknown>;
}

/** Where errors are sent. The only implementation that sends anything is Sentry's, in production. */
export interface ErrorReporter {
  captureException(error: Error, context: ReportContext): void;
  captureMessage(message: string, context: ReportContext): void;
  /** Sends what is waiting; called when the app shuts down. */
  flush(): Promise<void>;
}

/** Development and test: errors are logged locally and sent nowhere. */
export class NoopErrorReporter implements ErrorReporter {
  captureException(): void {}
  captureMessage(): void {}
  async flush(): Promise<void> {}
}
