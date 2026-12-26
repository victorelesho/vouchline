import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from '../config/env.validation.js';
import { DatabaseModule } from '../database/database.module.js';
import { TransactionsModule } from '../domains/transactions/transactions.module.js';
import { EntitiesModule } from '../entities/entities.module.js';
import { TimeModule } from '../time/time.module.js';
import { SampleService } from './sample.service.js';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }), TimeModule, DatabaseModule, EntitiesModule, TransactionsModule],
  providers: [SampleService],
})
export class SampleModule {}
