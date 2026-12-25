import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { CodesModule } from '../../auth/codes/codes.module.js';
import { EmailModule } from '../../email/email.module.js';
import { EntitiesModule } from '../../entities/entities.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { UserLifecycleService } from './user-lifecycle.service.js';

@Module({
  imports: [ActivityModule, AuthModule, CodesModule, EmailModule, EntitiesModule],
  providers: [UserLifecycleService],
  exports: [UserLifecycleService],
})
export class UsersModule {}
