import { Module } from '@nestjs/common';
import { EntitiesModule } from '../../entities/entities.module.js';
import { PasswordModule } from '../password/password.module.js';
import { OneTimeCodeService } from './one-time-code.service.js';

@Module({
  imports: [EntitiesModule, PasswordModule],
  providers: [OneTimeCodeService],
  exports: [OneTimeCodeService],
})
export class CodesModule {}
