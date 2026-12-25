import type { ThrottlerStorage } from '@nestjs/throttler';
import type { Redis } from 'ioredis';

/** What the library expects back from `increment` (the type is not exported). */
type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

/**
 * Sliding-window counter, atomic on the Redis server so several API instances
 * share one count (CLAUDE.md sec. 5.1, 5.2). Hits are kept as a sorted set of
 * their times; hits older than the window are dropped first. A request over the
 * limit is refused and is not counted, so refused requests never extend the
 * window.
 *
 * KEYS[1] hitsKey
 * ARGV: 1 windowMs, 2 limit
 * Returns { totalHits, millisecondsUntilASlotFrees, blocked (0 or 1) }.
 */
const RECORD_HIT = `
local now = redis.call('TIME')
local nowMs = now[1] * 1000 + math.floor(now[2] / 1000)
local windowMs = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', nowMs - windowMs)
local hits = redis.call('ZCARD', KEYS[1])
local blocked = 0
if hits >= limit then
  blocked = 1
else
  redis.call('ZADD', KEYS[1], nowMs, nowMs .. '-' .. hits)
  hits = hits + 1
end
redis.call('PEXPIRE', KEYS[1], windowMs)
local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
local untilFree = windowMs
if oldest[2] then
  untilFree = tonumber(oldest[2]) + windowMs - nowMs
end
return { hits + blocked, untilFree, blocked }
`;

/**
 * Rate-limit counters in Redis, for `@nestjs/throttler`. The library's default
 * keeps counts in each instance's memory, which would multiply every limit by
 * the number of instances.
 */
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(
    private readonly redis: Redis,
    private readonly keyPrefix: string,
  ) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    if (blockDuration > 0) {
      // Not needed by the app, and not implemented: fail loudly, never differ silently.
      throw new Error('RedisThrottlerStorage does not support blockDuration.');
    }
    const [totalHits, untilFreeMs, blocked] = (await this.redis.eval(
      RECORD_HIT,
      1,
      `${this.keyPrefix}${throttlerName}:${key}`,
      ttl,
      limit,
    )) as [number, number, number];

    const seconds = Math.max(1, Math.ceil(untilFreeMs / 1000));
    return {
      totalHits,
      timeToExpire: seconds,
      isBlocked: blocked === 1,
      timeToBlockExpire: blocked === 1 ? seconds : 0,
    };
  }
}
