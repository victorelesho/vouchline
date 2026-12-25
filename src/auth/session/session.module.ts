import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { REDIS_CLIENT } from '../../redis/redis.module.js';
import { MAX_SESSIONS_PER_USER } from '../auth.constants.js';
import { UserSessionStore } from './user-session.store.js';

/** Key prefix for everything this app keeps in Redis for sessions. */
export const SESSION_KEY_PREFIX = 'vouchline:';

@Module({
  providers: [
    {
      provide: UserSessionStore,
      inject: [REDIS_CLIENT, ConfigService],
      useFactory: (redis: Redis, config: ConfigService<EnvironmentVariables, true>) =>
        new UserSessionStore({
          client: redis,
          ttlSeconds: config.get('SESSION_TTL_SECONDS', { infer: true }),
          maxSessionsPerUser: MAX_SESSIONS_PER_USER,
          keyPrefix: SESSION_KEY_PREFIX,
        }),
    },
  ],
  exports: [UserSessionStore],
})
export class SessionModule {}
