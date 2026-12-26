import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { AlertsService } from '../domains/transactions/alerts/alerts.service.js';
import { TransactionsModule } from '../domains/transactions/transactions.module.js';
import { PricesModule } from '../domains/prices/prices.module.js';
import { PriceRefreshService } from '../domains/prices/price-refresh.service.js';
import { PriceRefreshProcessor } from './price-refresh.processor.js';
import { PriceRefreshScheduler } from './price-refresh.scheduler.js';
import { DailyCheckProcessor } from './daily-check.processor.js';
import { DailyCheckScheduler } from './daily-check.scheduler.js';
import { DAILY_CHECK_QUEUE, DAILY_CHECK_TARGET, PRICE_REFRESH_QUEUE, PRICE_REFRESH_TARGET, type DailyCheckTarget, type PriceRefreshTarget } from './jobs.constants.js';

/** Where queue keys live in Redis: one prefix per environment, so dev and test never share a queue. */
export const queuePrefix = (appEnv: string): string => `vouchline-${appEnv}`;

/**
 * Scheduled and queued work (backend.md 6.9). Queues use their own Redis connection, as the shared client is
 * for sessions and rate limits. Any number of instances may run: the scheduler has a fixed id and the daily
 * jobs are idempotent.
 */
@Module({
  imports: [
    TransactionsModule,
    PricesModule,
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => ({
        connection: { url: config.get('REDIS_URL', { infer: true }) },
        prefix: queuePrefix(config.get('APP_ENV', { infer: true })),
      }),
    }),
    BullModule.registerQueue({ name: DAILY_CHECK_QUEUE }, { name: PRICE_REFRESH_QUEUE }),
  ],
  providers: [
    DailyCheckScheduler,
    PriceRefreshScheduler,
    PriceRefreshProcessor,
    {
      provide: PRICE_REFRESH_TARGET,
      inject: [PriceRefreshService],
      useFactory: (refresh: PriceRefreshService): PriceRefreshTarget => ({ refreshAll: () => refresh.refreshAll() }),
    },
    DailyCheckProcessor,
    {
      provide: DAILY_CHECK_TARGET,
      inject: [AlertsService],
      useFactory: (alerts: AlertsService): DailyCheckTarget => ({
        openTransactionIds: () => alerts.openTransactionIds(),
        checkTransaction: (id) => alerts.evaluateById(id),
      }),
    },
  ],
})
export class JobsModule {}
