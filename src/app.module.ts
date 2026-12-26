import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AccountModule } from './auth/account/account.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ClientReportsModule } from './client-reports/client-reports.module.js';
import { validateEnvironment } from './config/env.validation.js';
import { DatabaseModule } from './database/database.module.js';
import { OrganizationsModule } from './domains/organizations/organizations.module.js';
import { PricesModule } from './domains/prices/prices.module.js';
import { TeamModule } from './domains/team/team.module.js';
import { TransactionsModule } from './domains/transactions/transactions.module.js';
import { EntitiesModule } from './entities/entities.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { LoggingModule } from './logging/logging.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { RedisModule } from './redis/redis.module.js';
import { TimeModule } from './time/time.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
    }),
    LoggingModule,
    TimeModule,
    DatabaseModule,
    EntitiesModule,
    RedisModule,
    RateLimitModule,
    AuthModule,
    AccountModule,
    TeamModule,
    OrganizationsModule,
    PricesModule,
    TransactionsModule,
    ClientReportsModule,
    JobsModule,
  ],
})
export class AppModule {}
