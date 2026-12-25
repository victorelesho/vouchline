import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { EntitiesModule } from '../../entities/entities.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { UsersModule } from '../users/users.module.js';
import { OrganizationsController } from './organizations.controller.js';
import { OrganizationsService } from './organizations.service.js';

@Module({
  imports: [ActivityModule, AuthModule, EntitiesModule, UsersModule],
  controllers: [OrganizationsController],
  providers: [OrganizationsService],
})
export class OrganizationsModule {}
