import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { InternalOwnerOnly } from '../../auth/access/internal-owner-only.decorator.js';
import { InternalStaffOnly } from '../../auth/access/internal-staff-only.decorator.js';
import { AgreementsService, type AgreementView } from './agreements.service.js';
import { CreateAgreementDto, UpdateAgreementDto } from './dto/agreement.dto.js';
import { VersionDto } from './dto/transaction.dto.js';

/**
 * Investment agreements, which give an investor read access to a transaction
 * (R4). Any Vouchline staff member can read them; only the owner writes
 * (README: "Manage organizations, users, access agreements"). Investors and
 * investees have no route here, so neither can change or end an agreement.
 */
@InternalStaffOnly()
@Controller('transactions/:transactionId/agreements')
export class AgreementsController {
  constructor(private readonly agreements: AgreementsService) {}

  @Get()
  list(@Param('transactionId') transactionId: string): Promise<AgreementView[]> {
    return this.agreements.list(transactionId);
  }

  @InternalOwnerOnly()
  @Post()
  create(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Body() dto: CreateAgreementDto,
  ): Promise<AgreementView> {
    return this.agreements.create(request.user!, transactionId, dto);
  }

  @InternalOwnerOnly()
  @Patch(':agreementId')
  update(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('agreementId') agreementId: string,
    @Body() dto: UpdateAgreementDto,
  ): Promise<AgreementView> {
    return this.agreements.update(request.user!, transactionId, agreementId, dto);
  }

  @InternalOwnerOnly()
  @Post(':agreementId/archive')
  @HttpCode(204)
  async archive(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('agreementId') agreementId: string,
    @Body() dto: VersionDto,
  ): Promise<void> {
    await this.agreements.archive(request.user!, transactionId, agreementId, dto.version);
  }
}
