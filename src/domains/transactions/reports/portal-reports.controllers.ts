import { Controller, Get, Header, Param, Req, StreamableFile } from '@nestjs/common';
import type { Request } from 'express';
import { InvesteeOnly, InvestorOnly } from '../../../auth/access/portal-only.decorator.js';
import { PortalService } from '../portal.service.js';
import { EvidenceService } from './evidence.service.js';
import type { ReportVersionView } from './report-views.js';
import { ReportsService } from './reports.service.js';
import { toFileResponse } from './reports.controller.js';

/** Published reports and their evidence for an investor, only on transactions it holds under an agreement (R1, R4, R12). */
@InvestorOnly()
@Controller('portfolio/transactions/:transactionId/reports')
export class PortfolioReportsController {
  constructor(
    private readonly portal: PortalService,
    private readonly reports: ReportsService,
    private readonly evidence: EvidenceService,
  ) {}

  @Get()
  async list(@Req() request: Request, @Param('transactionId') transactionId: string): Promise<ReportVersionView[]> {
    return this.reports.publishedFor(await this.portal.investorTransactionId(request.user!, transactionId));
  }

  @Get('evidence/:evidenceId/file')
  @Header('Cache-Control', 'private, no-store')
  async file(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('evidenceId') evidenceId: string,
  ): Promise<StreamableFile> {
    const id = await this.portal.investorTransactionId(request.user!, transactionId);
    return toFileResponse(await this.evidence.readPublished(id, evidenceId));
  }
}

/** Published reports and their evidence for an investee, on its own transactions only (R2, R5, R12). */
@InvesteeOnly()
@Controller('my/transactions/:transactionId/reports')
export class MyReportsController {
  constructor(
    private readonly portal: PortalService,
    private readonly reports: ReportsService,
    private readonly evidence: EvidenceService,
  ) {}

  @Get()
  async list(@Req() request: Request, @Param('transactionId') transactionId: string): Promise<ReportVersionView[]> {
    return this.reports.publishedFor(await this.portal.investeeTransactionId(request.user!, transactionId));
  }

  @Get('evidence/:evidenceId/file')
  @Header('Cache-Control', 'private, no-store')
  async file(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('evidenceId') evidenceId: string,
  ): Promise<StreamableFile> {
    const id = await this.portal.investeeTransactionId(request.user!, transactionId);
    return toFileResponse(await this.evidence.readPublished(id, evidenceId));
  }
}
