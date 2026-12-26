import { randomUUID } from 'node:crypto';
import { Global, type INestApplication, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test, type TestingModule } from '@nestjs/testing';
import { Redis } from 'ioredis';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { configureApp } from '../../src/app.setup.js';
import { AccountModule } from '../../src/auth/account/account.module.js';
import { ClientReportsModule } from '../../src/client-reports/client-reports.module.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { MAX_SESSIONS_PER_USER } from '../../src/auth/auth.constants.js';
import { UserSessionStore } from '../../src/auth/session/user-session.store.js';
import { DatabaseModule } from '../../src/database/database.module.js';
import { OrganizationsModule } from '../../src/domains/organizations/organizations.module.js';
import { TeamModule } from '../../src/domains/team/team.module.js';
import { TransactionsModule } from '../../src/domains/transactions/transactions.module.js';
import { MAIL_TRANSPORT } from '../../src/email/email.constants.js';
import { EntitiesModule } from '../../src/entities/entities.module.js';
import { type ErrorReporter, type ReportContext } from '../../src/logging/error-reporter.js';
import { ERROR_REPORTER, LOG_SINK } from '../../src/logging/logging.constants.js';
import { LoggingModule } from '../../src/logging/logging.module.js';
import { RateLimitModule } from '../../src/rate-limit/rate-limit.module.js';
import { RedisThrottlerStorage } from '../../src/rate-limit/redis-throttler.storage.js';
import { RedisModule } from '../../src/redis/redis.module.js';
import {
  CLIENT_HEADER_NAME,
  CLIENT_HEADER_VALUE,
} from '../../src/security/security.constants.js';
import { ClockService } from '../../src/time/clock.service.js';
import { TimeModule } from '../../src/time/time.module.js';
import { FILE_STORAGE } from '../../src/file-storage/file-storage.constants.js';
import { EXCHANGE_RATE_SOURCE, PRICE_SOURCES } from '../../src/domains/prices/sources/price-source.js';
import { StubPriceSource, StubRateSource } from './stub-price-sources.js';
import { MemoryFileStorage } from './memory-file-storage.js';
import { MailOutbox } from './mail-outbox.js';
import { TestClock } from './test-clock.js';

export const WEB_ORIGIN = 'http://localhost:5173';
export const TTL_SECONDS = 28800;

/** The headers every state-changing request from the web app carries. */
export const webHeaders = {
  Origin: WEB_ORIGIN,
  [CLIENT_HEADER_NAME]: CLIENT_HEADER_VALUE,
};

/** A rate-limit store that counts nothing, for tests that are not about limits. */
const unlimitedStorage = {
  increment: async () => ({
    totalHits: 1,
    timeToExpire: 60,
    isBlocked: false,
    timeToBlockExpire: 0,
  }),
};

/** Everything the app tried to send to Sentry. Nothing leaves the machine. */
export class CapturingErrorReporter implements ErrorReporter {
  readonly captured: Array<{ kind: 'exception' | 'message'; text: string; context: ReportContext }> = [];
  captureException(error: Error, context: ReportContext): void {
    this.captured.push({ kind: 'exception', text: `${error.message}\n${error.stack ?? ''}`, context });
  }
  captureMessage(message: string, context: ReportContext): void {
    this.captured.push({ kind: 'message', text: message, context });
  }
  async flush(): Promise<void> {}
  clear(): void {
    this.captured.length = 0;
  }
}

export interface TestApp {
  /** Every log line the app wrote (JSON text). */
  logs: string[];
  reporter: CapturingErrorReporter;
  app: INestApplication;
  moduleRef: TestingModule;
  redis: Redis;
  store: UserSessionStore;
  clock: TestClock;
  /** Every email the app tried to send. Nothing leaves the machine. */
  outbox: MailOutbox;
  /** Every evidence file the app stored. Nothing leaves the machine. */
  storage: MemoryFileStorage;
  /** The price and exchange-rate sources of the app: stand-ins the test controls, never the network. */
  priceSource: StubPriceSource;
  rateSource: StubRateSource;
  /** A client that looks like the web app (right Origin and header). */
  webAgent: () => ReturnType<typeof request.agent>;
  /** Every Redis key this app creates starts with this, so tests can look at their own keys only. */
  keyPrefix: string;
  deleteOwnKeys: () => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Builds the real app (sessions, CSRF, CORS, rate limits) against an in-memory
 * MongoDB and the Redis on this machine. Every Redis key lives under a random
 * per-run prefix and only those keys are ever deleted; nothing is flushed.
 * Passport is a process-wide singleton: build one app per test file.
 *
 * `rateLimit: 'redis'` uses the real Redis limiter; the default counts nothing.
 */
export async function createTestApp(
  options: { rateLimit?: 'off' | 'redis' } = {},
): Promise<TestApp> {
  const keyPrefix = `test-${randomUUID()}:`;
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const redis = new Redis({ host: '127.0.0.1', port: 6379 });
  await redis.ping();
  const clock = new TestClock();
  const logs: string[] = [];
  const reporter = new CapturingErrorReporter();
  const outbox = new MailOutbox();
  const storage = new MemoryFileStorage();
  const priceSource = new StubPriceSource();
  const rateSource = new StubRateSource();
  const store = new UserSessionStore({
    client: redis,
    ttlSeconds: TTL_SECONDS,
    maxSessionsPerUser: MAX_SESSIONS_PER_USER,
    keyPrefix,
  });
  const throttlerStorage =
    options.rateLimit === 'redis'
      ? new RedisThrottlerStorage(redis, `${keyPrefix}rate:`)
      : unlimitedStorage;

  const settings: Record<string, unknown> = {
    APP_ENV: 'test',
    MONGODB_URI: replSet.getUri(),
    REDIS_URL: 'redis://127.0.0.1:6379',
    SESSION_SECRET: 's'.repeat(40),
    SESSION_TTL_SECONDS: TTL_SECONDS,
    COOKIE_DOMAIN: 'localhost',
    WEB_ORIGIN,
    EMAIL_FROM: 'no-reply@vouchline.test',
    EMAIL_FROM_NAME: 'Vouchline',
  };
  @Global()
  @Module({
    providers: [
      {
        provide: ConfigService,
        useValue: {
          get: (key: string) => settings[key],
          getOrThrow: (key: string) => settings[key],
        },
      },
    ],
    exports: [ConfigService],
  })
  class TestConfigModule {}

  const moduleRef = await Test.createTestingModule({
    imports: [
      TestConfigModule,
      LoggingModule,
      ClientReportsModule,
      TimeModule,
      DatabaseModule,
      EntitiesModule,
      RedisModule,
      RateLimitModule,
      AuthModule,
      AccountModule,
      TeamModule,
      OrganizationsModule,
      TransactionsModule,
    ],
  })
    .overrideProvider(LOG_SINK)
    .useValue((line: string) => logs.push(line))
    .overrideProvider(ERROR_REPORTER)
    .useValue(reporter)
    .overrideProvider(ClockService)
    .useValue(clock)
    .overrideProvider(UserSessionStore)
    .useValue(store)
    .overrideProvider(MAIL_TRANSPORT)
    .useValue(outbox.transport)
    .overrideProvider(FILE_STORAGE)
    .useValue(storage)
    .overrideProvider(PRICE_SOURCES)
    .useValue([priceSource])
    .overrideProvider(EXCHANGE_RATE_SOURCE)
    .useValue(rateSource)
    .overrideProvider(ThrottlerStorage)
    .useValue(throttlerStorage)
    .compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  const deleteOwnKeys = async () => {
    for await (const keys of redis.scanStream({ match: `${keyPrefix}*`, count: 100 })) {
      if ((keys as string[]).length > 0) await redis.del(...(keys as string[]));
    }
  };

  return {
    logs,
    reporter,
    app,
    moduleRef,
    redis,
    store,
    clock,
    outbox,
    storage,
    priceSource,
    rateSource,
    webAgent: () => request.agent(app.getHttpServer()).set(webHeaders),
    keyPrefix,
    deleteOwnKeys,
    close: async () => {
      await deleteOwnKeys();
      await app.close();
      redis.disconnect();
      await replSet.stop();
    },
  };
}
