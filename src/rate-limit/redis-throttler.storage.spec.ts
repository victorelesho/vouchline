import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

/**
 * Runs against the Redis on this machine, under a random per-run key prefix.
 * Only those keys are ever deleted; nothing is flushed (CLAUDE.md sec. 3).
 */
describe('RedisThrottlerStorage (CLAUDE.md sec. 5.1, 5.2)', () => {
  let redis: Redis;
  const keyPrefix = `test-${randomUUID()}:rate:`;
  let storage: RedisThrottlerStorage;

  async function deleteOwnKeys() {
    for await (const keys of redis.scanStream({ match: `${keyPrefix}*`, count: 100 })) {
      if ((keys as string[]).length > 0) await redis.del(...(keys as string[]));
    }
  }

  const hit = (key: string, limit = 3, ttlMs = 60_000) =>
    storage.increment(key, ttlMs, limit, 0, 'default');

  beforeAll(async () => {
    redis = new Redis({ host: '127.0.0.1', port: 6379 });
    await redis.ping();
    storage = new RedisThrottlerStorage(redis, keyPrefix);
  });
  afterEach(deleteOwnKeys);
  afterAll(async () => {
    await deleteOwnKeys();
    redis.disconnect();
  });

  it('counts hits up to the limit and then refuses', async () => {
    const results = [];
    for (let i = 0; i < 5; i += 1) results.push(await hit('a'));
    expect(results.map((r) => r.totalHits)).toEqual([1, 2, 3, 4, 4]);
    expect(results.map((r) => r.isBlocked)).toEqual([false, false, false, true, true]);
  });

  it('a refused request is not counted, so refusals never extend the window', async () => {
    for (let i = 0; i < 3; i += 1) await hit('a');
    for (let i = 0; i < 20; i += 1) await hit('a');
    expect(await redis.zcard(`${keyPrefix}default:a`)).toBe(3);
  });

  it('keys are independent, and so are limiter names', async () => {
    for (let i = 0; i < 4; i += 1) await hit('a');
    expect((await hit('b')).isBlocked).toBe(false);
    const other = await storage.increment('a', 60_000, 3, 0, 'account');
    expect(other.isBlocked).toBe(false);
  });

  it('simultaneous requests (several instances) never exceed the limit', async () => {
    const results = await Promise.all(Array.from({ length: 60 }, () => hit('burst', 10)));
    expect(results.filter((r) => !r.isBlocked)).toHaveLength(10);
    expect(results.filter((r) => r.isBlocked)).toHaveLength(50);
    expect(await redis.zcard(`${keyPrefix}default:burst`)).toBe(10);
  });

  it('reports how long until a slot frees up, in whole seconds, at least 1', async () => {
    await hit('timing', 1, 30_000);
    const refused = await hit('timing', 1, 30_000);
    expect(refused.isBlocked).toBe(true);
    expect(refused.timeToBlockExpire).toBeGreaterThan(0);
    expect(refused.timeToBlockExpire).toBeLessThanOrEqual(30);
    expect(Number.isInteger(refused.timeToBlockExpire)).toBe(true);
  });

  it('allows requests again once the window has passed', async () => {
    const windowMs = 1_000;
    await hit('window', 1, windowMs);
    expect((await hit('window', 1, windowMs)).isBlocked).toBe(true);

    // Wait for the condition, not for a fixed time.
    const deadline = Date.now() + 10_000;
    let allowed = false;
    while (!allowed && Date.now() < deadline) {
      allowed = !(await hit('window', 1, windowMs)).isBlocked;
      if (!allowed) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(allowed).toBe(true);
  });

  it('leaves nothing behind once the window passes (the key expires)', async () => {
    await hit('expiry', 1, 500);
    const deadline = Date.now() + 10_000;
    while ((await redis.exists(`${keyPrefix}default:expiry`)) === 1 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(await redis.exists(`${keyPrefix}default:expiry`)).toBe(0);
  });

  it('refuses a block duration, which is not supported, instead of ignoring it', async () => {
    await expect(storage.increment('x', 60_000, 3, 5_000, 'default')).rejects.toThrow(
      /blockDuration/,
    );
  });
});
