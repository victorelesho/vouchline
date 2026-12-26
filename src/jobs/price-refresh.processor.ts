import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import type { Job } from 'bullmq';
import { PRICE_REFRESH_JOB, PRICE_REFRESH_QUEUE, PRICE_REFRESH_TARGET, type PriceRefreshTarget } from './jobs.constants.js';

/**
 * The daily price refresh. A source that fails is recorded as failed and the job still completes, because the
 * next day's run is the retry and the last good price stays, marked outdated (R30). Running it twice stores
 * the same values.
 */
@Processor(PRICE_REFRESH_QUEUE)
export class PriceRefreshProcessor extends WorkerHost {
  constructor(@Inject(PRICE_REFRESH_TARGET) private readonly target: PriceRefreshTarget) {
    super();
  }

  async process(job: Job): Promise<{ refreshed: string[]; failed: string[] }> {
    if (job.name !== PRICE_REFRESH_JOB) throw new Error(`Unknown job: ${job.name}`);
    return this.target.refreshAll();
  }
}
