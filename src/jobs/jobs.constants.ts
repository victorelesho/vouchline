/** The queue that holds the daily risk check (README R38). */
export const DAILY_CHECK_QUEUE = 'daily-checks';

/** One scheduler for the whole app, with a fixed id, so every instance registers the same one. */
export const DAILY_CHECK_SCHEDULER_ID = 'daily-risk-check';

/** Every day at 06:00 in the business timezone (the zone itself comes from `BUSINESS_TIMEZONE`). */
export const DAILY_CHECK_CRON = '0 6 * * *';

export const SWEEP_JOB = 'sweep';
export const CHECK_JOB = 'check-transaction';

/** What the daily check calls. The alerts service is the real one; tests use a stand-in. */
export const DAILY_CHECK_TARGET = Symbol('DAILY_CHECK_TARGET');

export interface DailyCheckTarget {
  openTransactionIds(): Promise<string[]>;
  /** Re-evaluates one transaction. Safe to run twice. */
  checkTransaction(transactionId: string): Promise<void>;
}

export const RETRY_ATTEMPTS = 3;
export const RETRY_DELAY_MS = 30_000;
/** Finished jobs are kept for a day, so a repeat of the same day's job is recognised and skipped. */
export const KEEP_FINISHED_SECONDS = 24 * 60 * 60;

/** The queue that refreshes market prices (README sec. 5). */
export const PRICE_REFRESH_QUEUE = 'price-refresh';
export const PRICE_REFRESH_SCHEDULER_ID = 'price-refresh';
/** Every day at 05:30 in the business timezone: before the 06:00 risk check, so it works on fresh prices. */
export const PRICE_REFRESH_CRON = '30 5 * * *';
export const PRICE_REFRESH_JOB = 'refresh';

/** What the price refresh calls. The real one is `PriceRefreshService`; tests use a stand-in. */
export const PRICE_REFRESH_TARGET = Symbol('PRICE_REFRESH_TARGET');

export interface PriceRefreshTarget {
  refreshAll(): Promise<{ refreshed: string[]; failed: string[] }>;
}
