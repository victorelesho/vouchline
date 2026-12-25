import { Module } from '@nestjs/common';
import { EntitiesModule } from '../../entities/entities.module.js';
import { ActivityController } from './activity.controller.js';
import { ActivityQueryService } from './activity-query.service.js';
import { ActivityService } from './activity.service.js';

@Module({
  imports: [EntitiesModule],
  controllers: [ActivityController],
  providers: [ActivityService, ActivityQueryService],
  exports: [ActivityService],
})
export class ActivityModule {}
