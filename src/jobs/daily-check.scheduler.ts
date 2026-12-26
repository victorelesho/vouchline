import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { BUSINESS_TIMEZONE } from '../time/business-timezone.js';
import { DAILY_CHECK_CRON, DAILY_CHECK_QUEUE, DAILY_CHECK_SCHEDULER_ID, SWEEP_JOB } from './jobs.constants.js';

/**
 * Registers the one daily schedule when the app starts (backend.md 6.9). `upsertJobScheduler` with a fixed id
 * creates it or updates it in place, so any number of instances starting together leave exactly one scheduler.
 */
@Injectable()
export class DailyCheckScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(DAILY_CHECK_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.register();
  }

  async register(): Promise<void> {
    await this.queue.upsertJobScheduler(DAILY_CHECK_SCHEDULER_ID, { pattern: DAILY_CHECK_CRON, tz: BUSINESS_TIMEZONE }, { name: SWEEP_JOB });
  }
}
