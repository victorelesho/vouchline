import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { ActivityModule } from '../domains/activity/activity.module.js';
import { EntitiesModule } from '../entities/entities.module.js';
import { AccessService } from './access/access.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { LocalStrategy } from './local.strategy.js';
import { PasswordModule } from './password/password.module.js';
import { SessionModule } from './session/session.module.js';
import { SessionSerializer } from './session/session.serializer.js';
import { SessionAuthGuard } from './session-auth.guard.js';

@Module({
  imports: [ActivityModule, EntitiesModule, PasswordModule, PassportModule, SessionModule],
  controllers: [AuthController],
  providers: [
    AccessService,
    AuthService,
    LocalStrategy,
    SessionSerializer,
    SessionAuthGuard,
  ],
  exports: [AccessService, AuthService, SessionAuthGuard, SessionModule],
})
export class AuthModule {}
