import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { EntitiesModule } from '../../entities/entities.module.js';
import { UsersModule } from '../users/users.module.js';
import { TeamController } from './team.controller.js';
import { TeamService } from './team.service.js';

@Module({
  imports: [AuthModule, EntitiesModule, UsersModule],
  controllers: [TeamController],
  providers: [TeamService],
})
export class TeamModule {}
