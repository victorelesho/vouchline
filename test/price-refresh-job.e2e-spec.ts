import { randomUUID } from 'node:crypto';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PriceRefreshProcessor } from '../src/jobs/price-refresh.processor.js';
import { PriceRefreshScheduler } from '../src/jobs/price-refresh.scheduler.js';
import {
  PRICE_REFRESH_CRON,
  PRICE_REFRESH_JOB,
  PRICE_REFRESH_QUEUE,
  PRICE_REFRESH_SCHEDULER_ID,
  PRICE_REFRESH_TARGET,
  type PriceRefreshTarget,
} from '../src/jobs/jobs.constants.js';

class CountingTarget implements PriceRefreshTarget {
  runs = 0;
  async refreshAll(): Promise<{ refreshed: string[]; failed: string[] }> {
    this.runs += 1;
    return { refreshed: ['stand-in'], failed: [] };
  }
}

describe('the daily price refresh (README sec. 5), with two app instances sharing one queue', () => {
  const prefix = `test-${randomUUID()}`;
  const targets = [new CountingTarget(), new CountingTarget()];
  const instances: TestingModule[] = [];

  const build = async (target: CountingTarget) => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        BullModule.forRoot({ connection: { host: '127.0.0.1', port: 6379 }, prefix }),
        BullModule.registerQueue({ name: PRICE_REFRESH_QUEUE }),
      ],
      providers: [PriceRefreshScheduler, PriceRefreshProcessor, { provide: PRICE_REFRESH_TARGET, useValue: target }],
    }).compile();
    await moduleRef.init();
    instances.push(moduleRef);
    return moduleRef;
  };

  let queue: Queue;

  beforeAll(async () => {
    const [first] = await Promise.all(targets.map(build));
    queue = first!.get<Queue>(getQueueToken(PRICE_REFRESH_QUEUE));
  }, 60_000);

  afterAll(async () => {
    // Only this run's own keys (the random prefix) are removed.
    await queue?.obliterate({ force: true });
    await Promise.all(instances.map((instance) => instance.close()));
  }, 60_000);

  it('registers exactly one scheduler, at 05:30 in the business timezone, however many instances start', async () => {
    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({ key: PRICE_REFRESH_SCHEDULER_ID, pattern: PRICE_REFRESH_CRON, tz: 'Africa/Lagos' });
    expect(PRICE_REFRESH_CRON).toBe('30 5 * * *');
    await Promise.all(instances.map((instance) => instance.get(PriceRefreshScheduler).register()));
    expect(await queue.getJobSchedulers()).toHaveLength(1);
  });

  it('runs one refresh job on exactly one instance', async () => {
    const job = await queue.add(PRICE_REFRESH_JOB, {});
    await vi.waitFor(async () => expect((await queue.getJob(job.id!))?.finishedOn).toBeTruthy(), { timeout: 20_000 });
    expect(targets.reduce((sum, target) => sum + target.runs, 0)).toBe(1);
  });
});
