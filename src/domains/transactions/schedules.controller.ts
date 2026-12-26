import { Body, Controller, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { InternalStaffOnly } from '../../auth/access/internal-staff-only.decorator.js';
import { RequiresPermission } from '../../auth/access/requires-permission.decorator.js';
import {
  CreateInstalmentDto,
  CreateMilestoneDto,
  CreateMonitoringDateDto,
  UpdateInstalmentDto,
  UpdateMilestoneDto,
  UpdateMonitoringDateDto,
} from './dto/schedule.dto.js';
import { VersionDto } from './dto/transaction.dto.js';
import { SchedulesService } from './schedules.service.js';
import type { InstalmentView, MilestoneView, MonitoringDateView } from './schedule-views.js';

/**
 * The dated plan of a transaction, for Vouchline staff with `transaction.manage`
 * (README: "Create and edit transactions, positions, schedules"). Reading goes
 * through the transaction's detail, which carries the schedules.
 */
@InternalStaffOnly()
@RequiresPermission('transaction.manage')
@Controller('transactions/:transactionId')
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Post('milestones')
  addMilestone(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Body() dto: CreateMilestoneDto,
  ): Promise<MilestoneView> {
    return this.schedules.addMilestone(request.user!, transactionId, dto);
  }

  @Patch('milestones/:milestoneId')
  updateMilestone(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('milestoneId') milestoneId: string,
    @Body() dto: UpdateMilestoneDto,
  ): Promise<MilestoneView> {
    return this.schedules.updateMilestone(request.user!, transactionId, milestoneId, dto);
  }

  @Post('milestones/:milestoneId/archive')
  @HttpCode(204)
  async archiveMilestone(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('milestoneId') milestoneId: string,
    @Body() dto: VersionDto,
  ): Promise<void> {
    await this.schedules.archiveMilestone(request.user!, transactionId, milestoneId, dto.version);
  }

  @Post('monitoring-dates')
  addMonitoringDate(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Body() dto: CreateMonitoringDateDto,
  ): Promise<MonitoringDateView> {
    return this.schedules.addMonitoringDate(request.user!, transactionId, dto);
  }

  @Patch('monitoring-dates/:dateId')
  updateMonitoringDate(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('dateId') dateId: string,
    @Body() dto: UpdateMonitoringDateDto,
  ): Promise<MonitoringDateView> {
    return this.schedules.updateMonitoringDate(request.user!, transactionId, dateId, dto);
  }

  @Post('monitoring-dates/:dateId/archive')
  @HttpCode(204)
  async archiveMonitoringDate(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('dateId') dateId: string,
    @Body() dto: VersionDto,
  ): Promise<void> {
    await this.schedules.archiveMonitoringDate(request.user!, transactionId, dateId, dto.version);
  }

  @Post('positions/:positionId/instalments')
  addInstalment(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('positionId') positionId: string,
    @Body() dto: CreateInstalmentDto,
  ): Promise<InstalmentView> {
    return this.schedules.addInstalment(request.user!, transactionId, positionId, dto);
  }

  @Patch('positions/:positionId/instalments/:instalmentId')
  updateInstalment(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('positionId') positionId: string,
    @Param('instalmentId') instalmentId: string,
    @Body() dto: UpdateInstalmentDto,
  ): Promise<InstalmentView> {
    return this.schedules.updateInstalment(request.user!, transactionId, positionId, instalmentId, dto);
  }

  @Post('positions/:positionId/instalments/:instalmentId/archive')
  @HttpCode(204)
  async archiveInstalment(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('positionId') positionId: string,
    @Param('instalmentId') instalmentId: string,
    @Body() dto: VersionDto,
  ): Promise<void> {
    await this.schedules.archiveInstalment(request.user!, transactionId, positionId, instalmentId, dto.version);
  }
}
