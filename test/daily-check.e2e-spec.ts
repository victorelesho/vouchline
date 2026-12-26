import { randomUUID } from 'node:crypto';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DailyCheckProcessor } from '../src/jobs/daily-check.processor.js';
import { DailyCheckScheduler } from '../src/jobs/daily-check.scheduler.js';
import {
  DAILY_CHECK_CRON,
  DAILY_CHECK_QUEUE,
  DAILY_CHECK_SCHEDULER_ID,
  DAILY_CHECK_TARGET,
  SWEEP_JOB,
  type DailyCheckTarget,
} from '../src/jobs/jobs.constants.js';
import { ClockService } from '../src/time/clock.service.js';

/** Stands in for the alerts service: records which transactions were checked, and by which instance. */
class RecordingTarget implements DailyCheckTarget {
  readonly checked: string[] = [];
  constructor(private readonly ids: string[]) {}
  async openTransactionIds(): Promise<string[]> {
    return this.ids;
  }
  async checkTransaction(transactionId: string): Promise<void> {
    this.checked.push(transactionId);
  }
}

describe('the daily check (R38), with two app instances sharing one queue', () => {
  const prefix = `test-${randomUUID()}`;
  const ids = ['64b7f0f2a1b2c3d4e5f60001', '64b7f0f2a1b2c3d4e5f60002', '64b7f0f2a1b2c3d4e5f60003'];
  const targets = [new RecordingTarget(ids), new RecordingTarget(ids)];
  const instances: TestingModule[] = [];

  const build = async (target: RecordingTarget) => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        BullModule.forRoot({ connection: { host: '127.0.0.1', port: 6379 }, prefix }),
        BullModule.registerQueue({ name: DAILY_CHECK_QUEUE }),
      ],
      providers: [DailyCheckScheduler, DailyCheckProcessor, ClockService, { provide: DAILY_CHECK_TARGET, useValue: target }],
    }).compile();
    await moduleRef.init();
    instances.push(moduleRef);
    return moduleRef;
  };

  let queue: Queue;

  beforeAll(async () => {
    // Two instances start at the same moment, as two servers would after a deploy.
    const [first] = await Promise.all(targets.map(build));
    queue = first!.get<Queue>(getQueueToken(DAILY_CHECK_QUEUE));
  }, 60_000);

  afterAll(async () => {
    // Only this run's own keys (the random prefix) are removed.
    await queue?.obliterate({ force: true });
    await Promise.all(instances.map((instance) => instance.close()));
  }, 60_000);

  it('registers exactly one scheduler with the fixed id, the daily time and the business timezone', async () => {
    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({ key: DAILY_CHECK_SCHEDULER_ID, pattern: DAILY_CHECK_CRON, tz: 'Africa/Lagos' });
    // Registering again, as a restart would, still leaves one.
    await Promise.all(instances.map((instance) => instance.get(DailyCheckScheduler).register()));
    expect(await queue.getJobSchedulers()).toHaveLength(1);
  });

  it('checks every open transaction once, however many instances run and however often the sweep repeats', async () => {
    await queue.add(SWEEP_JOB, {});
    await vi.waitFor(() => expect(targets.flatMap((target) => target.checked).length).toBe(ids.length), { timeout: 20_000 });
    // The same day's sweep again adds no new checks.
    const second = await queue.add(SWEEP_JOB, {});
    await vi.waitFor(async () => expect((await queue.getJob(second.id!))?.finishedOn).toBeTruthy(), { timeout: 10_000 });
    // The sweep has finished, and so has any check it might have added.
    await vi.waitFor(async () => expect((await queue.getJobCounts('waiting', 'active', 'delayed')).waiting).toBe(0), { timeout: 10_000 });
    const all = targets.flatMap((target) => target.checked);
    expect(all.sort()).toEqual([...ids].sort());
  });
});
