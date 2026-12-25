import { Module } from '@nestjs/common';
import { ActivityModule } from '../../domains/activity/activity.module.js';
import { EmailModule } from '../../email/email.module.js';
import { EntitiesModule } from '../../entities/entities.module.js';
import { AuthModule } from '../auth.module.js';
import { CodesModule } from '../codes/codes.module.js';
import { PasswordModule } from '../password/password.module.js';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';

@Module({
  imports: [
    ActivityModule,
    AuthModule,
    CodesModule,
    EmailModule,
    EntitiesModule,
    PasswordModule,
  ],
  controllers: [AccountController],
  providers: [AccountService],
})
export class AccountModule {}
