import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { BUSINESS_TIMEZONE } from '../time/business-timezone.js';
import { PRICE_REFRESH_CRON, PRICE_REFRESH_JOB, PRICE_REFRESH_QUEUE, PRICE_REFRESH_SCHEDULER_ID } from './jobs.constants.js';

/** Registers the one daily price refresh with a fixed id, so any number of instances leave exactly one scheduler. */
@Injectable()
export class PriceRefreshScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(PRICE_REFRESH_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.register();
  }

  async register(): Promise<void> {
    await this.queue.upsertJobScheduler(PRICE_REFRESH_SCHEDULER_ID, { pattern: PRICE_REFRESH_CRON, tz: BUSINESS_TIMEZONE }, { name: PRICE_REFRESH_JOB });
  }
}
