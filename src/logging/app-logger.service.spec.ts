import { describe, expect, it } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { AppLogger } from './app-logger.service.js';
import { type ErrorReporter, type ReportContext } from './error-reporter.js';
import { runWithJobId, runWithLogContext } from './request-context.js';

function build(environment: 'production' | 'development' | 'test') {
  const lines: string[] = [];
  const sent: Array<{ kind: string; text: string; context: ReportContext }> = [];
  const reporter: ErrorReporter = {
    captureException: (error, context) => sent.push({ kind: 'exception', text: error.message, context }),
    captureMessage: (message, context) => sent.push({ kind: 'message', text: message, context }),
    flush: async () => {},
  };
  const config = { get: () => environment } as unknown as ConfigService<never, true>;
  return { logger: new AppLogger(config as never, (line) => lines.push(line), reporter), lines, sent };
}

describe('AppLogger (backend.md 6.5)', () => {
  it('production: only errors reach the reporter; warnings are logged; debug is dropped', () => {
    const { logger, lines, sent } = build('production');
    logger.debug('quiet');
    logger.log('info line');
    logger.warn('careful');
    expect(sent).toEqual([]);
    expect(lines.map((l) => JSON.parse(l).level)).toEqual(['info', 'warn']);
    logger.error('broken', 'at x', 'Billing');
    logger.fatal(new Error('down'));
    expect(sent.map((s) => s.kind)).toEqual(['message', 'exception']);
    expect(sent[0]?.context.tags).toEqual({ context: 'Billing' });
  });

  it('development: logs readable text, includes debug, reports nothing differently from the logger itself', () => {
    const { logger, lines } = build('development');
    logger.debug('hello', 'Ctx');
    expect(lines[0]).toBe('DEBUG [Ctx] hello');
  });

  it('every line carries the request id; background lines carry the job id', () => {
    const { logger, lines, sent } = build('production');
    runWithLogContext({ requestId: 'req-1' }, () => logger.error('boom'));
    runWithJobId('job-7', () => logger.warn('slow'));
    expect(JSON.parse(lines[0]!).requestId).toBe('req-1');
    expect(sent[0]?.context.requestId).toBe('req-1');
    expect(JSON.parse(lines[1]!).jobId).toBe('job-7');
  });

  it('cleans messages, stacks and details before writing or reporting', () => {
    const { logger, lines, sent } = build('production');
    logger.error('failed for ada@alpha.test', 'Error\n    at x (https://a.test/#email=a@b.test&code=AB12C-DE34F)', 'Ctx');
    logger.warn('with details', { password: 'hunter2', note: 'ok' });
    const all = lines.join('\n') + JSON.stringify(sent);
    expect(all).not.toMatch(/alpha\.test|hunter2|AB12C|a@b\.test/);
    expect(all).toContain('ok');
  });

  it('writes one JSON object per line, even when the message has line breaks', () => {
    const { logger, lines } = build('production');
    logger.warn('line one\nline two');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).message).toBe('line one\nline two');
  });
});
