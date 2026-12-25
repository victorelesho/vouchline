import { Inject, Injectable, type LoggerService, type LogLevel } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppEnvironment, type EnvironmentVariables } from '../config/env.validation.js';
import { type ErrorReporter, type ReportContext } from './error-reporter.js';
import { ERROR_REPORTER, LOG_SINK } from './logging.constants.js';
import { currentLogContext } from './request-context.js';
import { sanitize, scrubText } from './sanitize.js';

export type LogSink = (line: string) => void;
type Level = 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface ClientCrashReport {
  message: string;
  stack?: string;
  route: string;
  platform: string;
  appVersion: string;
}

const STACK_MARK = '\n    at ';

/**
 * The one logger (backend.md 6.5). Every line carries the request id (or job id),
 * is cleaned of secrets and personal data, and is plain text in development and
 * one JSON object per line elsewhere. Only errors go to the error reporter
 * (Sentry, in production); warnings stay in the normal logs and debug lines are
 * dropped in production. Request bodies are never logged.
 */
@Injectable()
export class AppLogger implements LoggerService {
  private readonly production: boolean;
  private readonly development: boolean;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    @Inject(LOG_SINK) private readonly sink: LogSink,
    @Inject(ERROR_REPORTER) private readonly reporter: ErrorReporter,
  ) {
    const environment = config.get('APP_ENV', { infer: true });
    this.production = environment === AppEnvironment.Production;
    this.development = environment === AppEnvironment.Development;
  }

  log(message: unknown, ...params: unknown[]): void {
    this.write('info', message, params);
  }
  warn(message: unknown, ...params: unknown[]): void {
    this.write('warn', message, params);
  }
  debug(message: unknown, ...params: unknown[]): void {
    this.write('debug', message, params);
  }
  verbose(message: unknown, ...params: unknown[]): void {
    this.write('debug', message, params);
  }
  error(message: unknown, ...params: unknown[]): void {
    this.write('error', message, params);
  }
  fatal(message: unknown, ...params: unknown[]): void {
    this.write('fatal', message, params);
  }

  /** The levels Nest should send here: no debug noise in production. */
  levels(): LogLevel[] {
    return this.production ? ['log', 'warn', 'error', 'fatal'] : ['log', 'warn', 'error', 'fatal', 'debug', 'verbose'];
  }

  /** An exception caught by the global filter. `context` names the route pattern, never a URL. */
  logException(exception: unknown, context: string, level: 'error' | 'debug' = 'error'): void {
    this.write(level, exception, [context]);
  }

  /** A crash reported by a client's error boundary (CLAUDE.md sec. 5.10). Already length-limited by the DTO. */
  logClientCrash(report: ClientCrashReport): void {
    const fields = {
      platform: report.platform,
      appVersion: report.appVersion,
      route: report.route,
      ...(report.stack ? { stack: scrubText(report.stack) } : {}),
    };
    this.emit('error', 'ClientCrash', `Client crash: ${scrubText(report.message)}`, fields);
    this.reporter.captureMessage(`Client crash: ${scrubText(report.message)}`, {
      ...currentLogContext(),
      tags: { source: 'client', platform: report.platform, appVersion: report.appVersion },
      extra: { route: report.route, ...(report.stack ? { stack: scrubText(report.stack) } : {}) },
    });
  }

  flush(): Promise<void> {
    return this.reporter.flush();
  }

  private write(level: Level, message: unknown, params: unknown[]): void {
    if (this.production && level === 'debug') return;
    const strings = params.filter((param): param is string => typeof param === 'string');
    const objects = params.filter((param) => typeof param === 'object' && param !== null);
    // Nest's convention: the last text is the context; for errors the text before it is the stack.
    let context = strings.length > 0 ? strings[strings.length - 1] : undefined;
    let stack = strings.length > 1 ? strings[0] : undefined;
    if (stack === undefined && context?.includes(STACK_MARK)) {
      stack = context;
      context = undefined;
    }
    if (message instanceof Error) stack ??= message.stack;
    const text = message instanceof Error ? message.message : typeof message === 'string' ? message : null;
    const fields = {
      ...(text === null && !(message instanceof Error) ? { details: sanitize(message) } : {}),
      ...(stack ? { stack: scrubText(stack) } : {}),
      ...(objects.length > 0 ? { details: sanitize(objects.length === 1 ? objects[0] : objects) } : {}),
    };
    const line = scrubText(text ?? 'Non-text log entry');
    this.emit(level, context ?? 'App', line, fields);

    if (level === 'error' || level === 'fatal') {
      const report: ReportContext = { ...currentLogContext(), tags: { context: context ?? 'App' } };
      if (message instanceof Error) {
        // A cleaned copy, so nothing reaches the reporter before it has been scrubbed.
        const clean = new Error(scrubText(message.message));
        clean.name = message.name;
        clean.stack = scrubText(message.stack ?? '');
        this.reporter.captureException(clean, report);
      } else {
        this.reporter.captureMessage(line, { ...report, extra: stack ? { stack: scrubText(stack) } : undefined });
      }
    }
  }

  private emit(level: Level, context: string, message: string, fields: Record<string, unknown>): void {
    const { requestId, jobId } = currentLogContext();
    if (this.development) {
      const ids = [requestId && `req ${requestId.slice(0, 8)}`, jobId && `job ${jobId}`].filter(Boolean).join(' ');
      const { stack, ...rest } = fields;
      const extra = Object.keys(rest).length > 0 ? ` ${JSON.stringify(rest)}` : '';
      const trace = typeof stack === 'string' ? `\n${stack}` : '';
      this.sink(`${level.toUpperCase().padEnd(5)} [${context}]${ids ? ` (${ids})` : ''} ${message}${extra}${trace}`);
      return;
    }
    this.sink(JSON.stringify({ level, context, requestId, jobId, message, ...fields }));
  }
}

export const writeToProcessOutput: LogSink = (line) => {
  process.stdout.write(`${line}\n`);
};
