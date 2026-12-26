import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from '../config/env.validation.js';
import { DatabaseModule } from '../database/database.module.js';
import { PricesModule } from '../domains/prices/prices.module.js';
import { TransactionsModule } from '../domains/transactions/transactions.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { LoggingModule } from '../logging/logging.module.js';
import { EntitiesModule } from '../entities/entities.module.js';
import { TimeModule } from '../time/time.module.js';
import { SampleService } from './sample.service.js';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }), TimeModule, LoggingModule, RedisModule, DatabaseModule, EntitiesModule, PricesModule, TransactionsModule],
  providers: [SampleService],
})
export class SampleModule {}
