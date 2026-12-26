import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { InternalStaffOnly } from '../../../auth/access/internal-staff-only.decorator.js';
import { InvesteeOnly, InvestorOnly } from '../../../auth/access/portal-only.decorator.js';
import { RequiresPermission } from '../../../auth/access/requires-permission.decorator.js';
import { VersionDto } from '../dto/transaction.dto.js';
import { PortalService } from '../portal.service.js';
import { isValidObjectId, Types } from 'mongoose';
import { notFound } from '../../domain-errors.js';
import { AlertsService } from './alerts.service.js';
import type { AlertView, RecommendationView } from './alert-views.js';
import { CreateRecommendationDto, ResolveAlertDto, UpdateRecommendationDto } from './dto/alert.dto.js';
import { RecommendationsService } from './recommendations.service.js';

function transactionObjectId(id: string): Types.ObjectId {
  if (!isValidObjectId(id)) throw notFound();
  return new Types.ObjectId(id);
}

/**
 * Alerts and recommendations for Vouchline staff (README sec. 3). Any staff member can read; resolving an alert
 * and marking a recommendation done need `alert.resolve`; writing recommendations needs `monitoring.record`.
 */
@InternalStaffOnly()
@Controller('transactions/:transactionId')
export class AlertsController {
  constructor(
    private readonly alerts: AlertsService,
    private readonly recommendations: RecommendationsService,
  ) {}

  @Get('alerts')
  listAlerts(@Param('transactionId') transactionId: string): Promise<AlertView[]> {
    return this.alerts.listFor(transactionObjectId(transactionId), { kind: 'staff' });
  }

  @Post('alerts/:alertId/resolve')
  @HttpCode(200)
  @RequiresPermission('alert.resolve')
  resolve(@Req() request: Request, @Param('transactionId') transactionId: string, @Param('alertId') alertId: string, @Body() dto: ResolveAlertDto): Promise<AlertView> {
    return this.alerts.resolve(request.user!, transactionId, alertId, dto.note.trim());
  }

  @Get('recommendations')
  listRecommendations(@Param('transactionId') transactionId: string): Promise<RecommendationView[]> {
    return this.recommendations.list(transactionObjectId(transactionId));
  }

  @Post('recommendations')
  @RequiresPermission('monitoring.record')
  create(@Req() request: Request, @Param('transactionId') transactionId: string, @Body() dto: CreateRecommendationDto): Promise<RecommendationView> {
    return this.recommendations.create(request.user!, transactionId, dto);
  }

  @Patch('recommendations/:id')
  @RequiresPermission('monitoring.record')
  update(@Req() request: Request, @Param('transactionId') transactionId: string, @Param('id') id: string, @Body() dto: UpdateRecommendationDto): Promise<RecommendationView> {
    return this.recommendations.update(request.user!, transactionId, id, dto);
  }

  @Post('recommendations/:id/done')
  @HttpCode(200)
  @RequiresPermission('alert.resolve')
  done(@Req() request: Request, @Param('transactionId') transactionId: string, @Param('id') id: string, @Body() dto: VersionDto): Promise<RecommendationView> {
    return this.recommendations.markDone(request.user!, transactionId, id, dto.version);
  }

  @Post('recommendations/:id/reopen')
  @HttpCode(200)
  @RequiresPermission('alert.resolve')
  reopen(@Req() request: Request, @Param('transactionId') transactionId: string, @Param('id') id: string, @Body() dto: VersionDto): Promise<RecommendationView> {
    return this.recommendations.reopen(request.user!, transactionId, id, dto.version);
  }

  @Post('recommendations/:id/archive')
  @HttpCode(204)
  @RequiresPermission('monitoring.record')
  async archive(@Req() request: Request, @Param('transactionId') transactionId: string, @Param('id') id: string, @Body() dto: VersionDto): Promise<void> {
    await this.recommendations.archive(request.user!, transactionId, id, dto.version);
  }
}

/** What an investor sees: alerts on its own transactions, without staff-only ones or another investor's repayment risk (R1, R24, R27). */
@InvestorOnly()
@Controller('portfolio/transactions/:transactionId')
export class PortfolioAlertsController {
  constructor(
    private readonly portal: PortalService,
    private readonly alerts: AlertsService,
    private readonly recommendations: RecommendationsService,
  ) {}

  @Get('alerts')
  async listAlerts(@Req() request: Request, @Param('transactionId') transactionId: string): Promise<AlertView[]> {
    const id = await this.portal.investorTransactionId(request.user!, transactionId);
    return this.alerts.listFor(id, { kind: 'investor', investorOrganizationId: new Types.ObjectId(request.user!.access._organizationId) });
  }

  @Get('recommendations')
  async listRecommendations(@Req() request: Request, @Param('transactionId') transactionId: string): Promise<RecommendationView[]> {
    return this.recommendations.list(await this.portal.investorTransactionId(request.user!, transactionId));
  }
}

/** What an investee sees on its own transactions, without staff-only alerts (R24, R27). */
@InvesteeOnly()
@Controller('my/transactions/:transactionId')
export class MyAlertsController {
  constructor(
    private readonly portal: PortalService,
    private readonly alerts: AlertsService,
    private readonly recommendations: RecommendationsService,
  ) {}

  @Get('alerts')
  async listAlerts(@Req() request: Request, @Param('transactionId') transactionId: string): Promise<AlertView[]> {
    return this.alerts.listFor(await this.portal.investeeTransactionId(request.user!, transactionId), { kind: 'investee' });
  }

  @Get('recommendations')
  async listRecommendations(@Req() request: Request, @Param('transactionId') transactionId: string): Promise<RecommendationView[]> {
    return this.recommendations.list(await this.portal.investeeTransactionId(request.user!, transactionId));
  }
}
