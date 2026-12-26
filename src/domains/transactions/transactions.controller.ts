import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { InternalStaffOnly } from '../../auth/access/internal-staff-only.decorator.js';
import { RequiresPermission } from '../../auth/access/requires-permission.decorator.js';
import type { SkipLimitPage } from '../../pagination/skip-limit.js';
import {
  CreatePositionDto,
  CreateTransactionDto,
  OrganizationOptionsQueryDto,
  TransactionListQueryDto,
  UpdatePositionDto,
  UpdateTransactionDto,
  VersionDto,
} from './dto/transaction.dto.js';
import type {
  PositionView,
  TransactionDetailView,
  TransactionView,
} from './transaction-views.js';
import { TransactionsService, type InvestorExposureView, type OrganizationOption } from './transactions.service.js';

/**
 * Transactions and investor positions, for Vouchline staff (README sec. 3,
 * "Who can do what"). Any staff member can read; creating and editing needs
 * the `transaction.manage` permission, which the owner and the Monitoring
 * Officer hold. Investors and investees never reach these routes (R1, R2).
 */
@InternalStaffOnly()
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get()
  list(@Query() query: TransactionListQueryDto): Promise<SkipLimitPage<TransactionView>> {
    return this.transactions.list(query);
  }

  /** The active investors or investees to pick from on a transaction form. */
  @Get('lookups/organizations')
  organizationOptions(@Query() query: OrganizationOptionsQueryDto): Promise<OrganizationOption[]> {
    return this.transactions.organizationOptions(query.domain, query.search);
  }

  /** R16: one investor's exposure across all its positions. */
  @Get('exposure/investors/:investorId')
  investorExposure(@Param('investorId') investorId: string): Promise<InvestorExposureView> {
    return this.transactions.investorExposure(investorId);
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<TransactionDetailView> {
    return this.transactions.get(id);
  }

  @RequiresPermission('transaction.manage')
  @Post()
  create(@Req() request: Request, @Body() dto: CreateTransactionDto): Promise<TransactionDetailView> {
    return this.transactions.create(request.user!, dto);
  }

  @RequiresPermission('transaction.manage')
  @Patch(':id')
  update(
    @Req() request: Request,
    @Param('id') id: string,
    @Body() dto: UpdateTransactionDto,
  ): Promise<TransactionDetailView> {
    return this.transactions.update(request.user!, id, dto);
  }

  @RequiresPermission('transaction.manage')
  @Post(':id/archive')
  @HttpCode(204)
  async archive(@Req() request: Request, @Param('id') id: string, @Body() dto: VersionDto): Promise<void> {
    await this.transactions.archive(request.user!, id, dto.version);
  }

  /** R15 */
  @RequiresPermission('transaction.manage')
  @Post(':id/positions')
  addPosition(
    @Req() request: Request,
    @Param('id') id: string,
    @Body() dto: CreatePositionDto,
  ): Promise<PositionView> {
    return this.transactions.addPosition(request.user!, id, dto);
  }

  @RequiresPermission('transaction.manage')
  @Patch(':id/positions/:positionId')
  updatePosition(
    @Req() request: Request,
    @Param('id') id: string,
    @Param('positionId') positionId: string,
    @Body() dto: UpdatePositionDto,
  ): Promise<PositionView> {
    return this.transactions.updatePosition(request.user!, id, positionId, dto);
  }

  @RequiresPermission('transaction.manage')
  @Post(':id/positions/:positionId/archive')
  @HttpCode(204)
  async archivePosition(
    @Req() request: Request,
    @Param('id') id: string,
    @Param('positionId') positionId: string,
    @Body() dto: VersionDto,
  ): Promise<void> {
    await this.transactions.archivePosition(request.user!, id, positionId, dto.version);
  }
}
