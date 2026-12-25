import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import type { ExecutionContext } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import { AppThrottlerGuard } from './app-throttler.guard.js';
import {
  ACCOUNT_LIMIT,
  ACCOUNT_LIMIT_ATTEMPTS,
  ACCOUNT_LIMIT_WINDOW_MS,
  IP_LIMIT,
  IP_LIMIT_PER_MINUTE,
  MINUTE_MS,
  RATE_LIMIT_KEY_PREFIX,
} from './rate-limit.constants.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { LIMIT_BY_ACCOUNT_KEY, type AccountTracker } from './sensitive-route.decorator.js';

/** The email in the request body, if (and only if) it is plain text. */
function emailOf(request: Record<string, unknown>): string | undefined {
  const body = request['body'] as Record<string, unknown> | undefined;
  const email = body?.['email'];
  return typeof email === 'string' && email.length > 0
    ? email.trim().toLowerCase()
    : undefined;
}

/** The signed-in user's id, set by the session middleware before guards run. */
function userIdOf(request: Record<string, unknown>): string | undefined {
  const user = request['user'] as { _userId?: unknown } | undefined;
  return typeof user?._userId === 'string' ? user._userId : undefined;
}

/** Who the account limit counts on this route, or undefined when there is nobody to count. */
function accountOf(request: Record<string, unknown>, context: ExecutionContext): string | undefined {
  const mode = Reflect.getMetadata(LIMIT_BY_ACCOUNT_KEY, context.getHandler()) as
    | AccountTracker
    | undefined;
  if (mode === 'user') return userIdOf(request);
  if (mode === 'email') return emailOf(request);
  return undefined;
}

/**
 * Rate limiting for every route, with counters in Redis so the limits hold
 * across several API instances. Two limits: per IP address (all routes), and
 * per account email (only routes marked `@SensitiveRoute()`).
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [REDIS_CLIENT],
      useFactory: (redis: Redis) => ({
        storage: new RedisThrottlerStorage(redis, RATE_LIMIT_KEY_PREFIX),
        // `blockDuration: 0` must be explicit: when it is left out the guard
        // sets it to the whole window, which means a full lockout. We use a
        // sliding window instead (see redis-throttler.storage.ts).
        throttlers: [
          { name: IP_LIMIT, ttl: MINUTE_MS, limit: IP_LIMIT_PER_MINUTE, blockDuration: 0 },
          {
            name: ACCOUNT_LIMIT,
            ttl: ACCOUNT_LIMIT_WINDOW_MS,
            limit: ACCOUNT_LIMIT_ATTEMPTS,
            blockDuration: 0,
            getTracker: (request, context) => accountOf(request, context) ?? '',
            // Only marked routes with someone to count are limited per account.
            skipIf: (context: ExecutionContext) =>
              accountOf(context.switchToHttp().getRequest(), context) === undefined,
          },
        ],
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class RateLimitModule {}
