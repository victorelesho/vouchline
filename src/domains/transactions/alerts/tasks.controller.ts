import { Controller, Get, Query } from '@nestjs/common';
import { InternalStaffOnly } from '../../../auth/access/internal-staff-only.decorator.js';
import { TaskAlertsQueryDto } from './dto/task.dto.js';
import { TasksService, type AlertTask, type ReportTask, type TaskPage, type TasksView } from './tasks.service.js';
import { CursorQueryDto } from '../../../pagination/page-query.dto.js';

/** The Tasks page and the dashboard counts for Vouchline staff. */
@InternalStaffOnly()
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  list(): Promise<TasksView> {
    return this.tasks.forStaff();
  }

  /** The next page of open alerts. */
  @Get('alerts')
  alerts(@Query() query: TaskAlertsQueryDto): Promise<TaskPage<AlertTask>> {
    return this.tasks.alertPage(query);
  }

  /** The next page of reports waiting for review. */
  @Get('reports')
  reports(@Query() query: CursorQueryDto): Promise<TaskPage<ReportTask>> {
    return this.tasks.reportPage(query);
  }
}
