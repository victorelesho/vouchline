import { AsyncLocalStorage } from 'node:async_hooks';

/** What every log line of one flow shares: the request it belongs to, or the background job. */
export interface LogContext {
  requestId?: string;
  jobId?: string;
}

const storage = new AsyncLocalStorage<LogContext>();

export function runWithLogContext<T>(context: LogContext, work: () => T): T {
  return storage.run(context, work);
}

export function currentLogContext(): LogContext {
  return storage.getStore() ?? {};
}

/** For background job processors: everything they log carries the job id (backend.md 6.5). */
export function runWithJobId<T>(jobId: string, work: () => T): T {
  return runWithLogContext({ jobId }, work);
}
