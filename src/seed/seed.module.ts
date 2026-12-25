import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PasswordModule } from '../auth/password/password.module.js';
import { validateEnvironment } from '../config/env.validation.js';
import { DatabaseModule } from '../database/database.module.js';
import { EntitiesModule } from '../entities/entities.module.js';
import { TimeModule } from '../time/time.module.js';
import { SeedService } from './seed.service.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    TimeModule,
    DatabaseModule,
    EntitiesModule,
    PasswordModule,
  ],
  providers: [SeedService],
})
export class SeedModule {}
