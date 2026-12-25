import { Controller, Get, Query } from '@nestjs/common';
import { InternalOwnerOnly } from '../../auth/access/internal-owner-only.decorator.js';
import type { CursorPage } from '../../pagination/cursor.js';
import { ActivityQueryService, type ActivityView } from './activity-query.service.js';
import { ActivityQueryDto } from './dto/activity-query.dto.js';

/** R42: the history, for the Vouchline owner only. It can be read and never changed. */
@InternalOwnerOnly()
@Controller('activity')
export class ActivityController {
  constructor(private readonly activity: ActivityQueryService) {}

  @Get()
  list(@Query() query: ActivityQueryDto): Promise<CursorPage<ActivityView>> {
    return this.activity.list(query);
  }
}
