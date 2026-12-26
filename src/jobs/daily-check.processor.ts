import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { businessCalendarDate } from '../time/business-day.js';
import { ClockService } from '../time/clock.service.js';
import {
  CHECK_JOB,
  DAILY_CHECK_QUEUE,
  DAILY_CHECK_TARGET,
  KEEP_FINISHED_SECONDS,
  RETRY_ATTEMPTS,
  RETRY_DELAY_MS,
  SWEEP_JOB,
  type DailyCheckTarget,
} from './jobs.constants.js';

/**
 * The daily risk check (R38). The sweep job lists the open transactions and queues one small check per
 * transaction; each check re-evaluates that transaction. Both are safe to run twice: a check job's id holds
 * the transaction and the business day, so a repeated sweep adds nothing new, and the evaluation itself changes
 * nothing when nothing has changed (R25).
 */
@Processor(DAILY_CHECK_QUEUE)
export class DailyCheckProcessor extends WorkerHost {
  constructor(
    @InjectQueue(DAILY_CHECK_QUEUE) private readonly queue: Queue,
    @Inject(DAILY_CHECK_TARGET) private readonly target: DailyCheckTarget,
    private readonly clock: ClockService,
  ) {
    super();
  }

  async process(job: Job): Promise<number | void> {
    if (job.name === SWEEP_JOB) return this.sweep();
    if (job.name === CHECK_JOB) return this.target.checkTransaction((job.data as { transactionId: string }).transactionId);
    throw new Error(`Unknown job: ${job.name}`);
  }

  private async sweep(): Promise<number> {
    const day = businessCalendarDate(this.clock.now()).toISOString().slice(0, 10);
    const ids = await this.target.openTransactionIds();
    await this.queue.addBulk(
      ids.map((transactionId) => ({
        name: CHECK_JOB,
        data: { transactionId },
        opts: {
          jobId: `check-${transactionId}-${day}`,
          attempts: RETRY_ATTEMPTS,
          backoff: { type: 'exponential', delay: RETRY_DELAY_MS },
          removeOnComplete: { age: KEEP_FINISHED_SECONDS },
          removeOnFail: { age: KEEP_FINISHED_SECONDS * 7 },
        },
      })),
    );
    return ids.length;
  }
}
