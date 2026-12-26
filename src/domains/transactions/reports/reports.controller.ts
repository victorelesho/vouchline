import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
  Header,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { InternalStaffOnly } from '../../../auth/access/internal-staff-only.decorator.js';
import { RequiresPermission } from '../../../auth/access/requires-permission.decorator.js';
import { MAX_EVIDENCE_BYTES } from '../../../file-storage/file-storage.constants.js';
import { VersionDto } from '../dto/transaction.dto.js';
import { AmendReportDto, CreateReportDto, ReturnReportDto, UpdateReportDto } from './dto/report.dto.js';
import { EvidenceService, type EvidenceDownload, type UploadedEvidence } from './evidence.service.js';
import type { EvidenceView, ReportVersionView } from './report-views.js';
import { ReportsService } from './reports.service.js';

/** The same download headers everywhere: shown in the browser, never cached, never reinterpreted. */
export function toFileResponse(file: EvidenceDownload): StreamableFile {
  return new StreamableFile(file.bytes, {
    type: file.contentType,
    disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
  });
}

/**
 * Monitoring reports and their evidence, for Vouchline staff (README sec. 3, "Who can do what"): recording
 * needs `monitoring.record`; returning, verifying and publishing need `report.review` (R8 is checked on top).
 * Any staff member can read.
 */
@InternalStaffOnly()
@Controller('transactions/:transactionId/reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly evidence: EvidenceService,
  ) {}

  @Get()
  list(@Param('transactionId') transactionId: string): Promise<ReportVersionView[]> {
    return this.reports.list(transactionId);
  }

  @Post()
  @RequiresPermission('monitoring.record')
  create(@Req() request: Request, @Param('transactionId') transactionId: string, @Body() dto: CreateReportDto): Promise<ReportVersionView> {
    return this.reports.create(request.user!, transactionId, dto);
  }

  @Patch(':versionId')
  @RequiresPermission('monitoring.record')
  update(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('versionId') versionId: string,
    @Body() dto: UpdateReportDto,
  ): Promise<ReportVersionView> {
    return this.reports.update(request.user!, transactionId, versionId, dto);
  }

  @Post(':versionId/verify')
  @HttpCode(200)
  @RequiresPermission('report.review')
  verify(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('versionId') versionId: string,
    @Body() dto: VersionDto,
  ): Promise<ReportVersionView> {
    return this.reports.verify(request.user!, transactionId, versionId, dto.version);
  }

  @Post(':versionId/return')
  @HttpCode(200)
  @RequiresPermission('report.review')
  returnToDraft(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('versionId') versionId: string,
    @Body() dto: ReturnReportDto,
  ): Promise<ReportVersionView> {
    return this.reports.returnToDraft(request.user!, transactionId, versionId, dto);
  }

  @Post(':versionId/publish')
  @HttpCode(200)
  @RequiresPermission('report.review')
  publish(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('versionId') versionId: string,
    @Body() dto: VersionDto,
  ): Promise<ReportVersionView> {
    return this.reports.publish(request.user!, transactionId, versionId, dto.version);
  }

  @Post(':versionId/amend')
  @RequiresPermission('monitoring.record')
  amend(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('versionId') versionId: string,
    @Body() dto: AmendReportDto,
  ): Promise<ReportVersionView> {
    return this.reports.amend(request.user!, transactionId, versionId, dto);
  }

  @Post(':versionId/archive')
  @HttpCode(204)
  @RequiresPermission('monitoring.record')
  async archive(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('versionId') versionId: string,
    @Body() dto: VersionDto,
  ): Promise<void> {
    await this.reports.archive(request.user!, transactionId, versionId, dto.version);
  }

  @Post(':versionId/evidence')
  @RequiresPermission('monitoring.record')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_EVIDENCE_BYTES, files: 1 } }))
  upload(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('versionId') versionId: string,
    @UploadedFile() file: UploadedEvidence | undefined,
  ): Promise<EvidenceView> {
    return this.evidence.upload(request.user!, transactionId, versionId, file);
  }

  @Post('evidence/:evidenceId/archive')
  @HttpCode(204)
  @RequiresPermission('monitoring.record')
  async archiveEvidence(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('evidenceId') evidenceId: string,
  ): Promise<void> {
    await this.evidence.archive(request.user!, transactionId, evidenceId);
  }

  @Get('evidence/:evidenceId/file')
  @Header('Cache-Control', 'private, no-store')
  async file(@Param('transactionId') transactionId: string, @Param('evidenceId') evidenceId: string): Promise<StreamableFile> {
    return toFileResponse(await this.evidence.readForStaff(transactionId, evidenceId));
  }
}
