import { Body, Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { InternalOwnerOnly } from '../../auth/access/internal-owner-only.decorator.js';
import { InternalStaffOnly } from '../../auth/access/internal-staff-only.decorator.js';
import { RequiresPermission } from '../../auth/access/requires-permission.decorator.js';
import { RecordRepaymentDto, ReverseRepaymentDto } from './dto/repayment.dto.js';
import { VersionDto } from './dto/transaction.dto.js';
import { RepaymentsService } from './repayments.service.js';
import type { RepaymentEntryView } from './repayment-views.js';
import type { TransactionDetailView } from './transaction-views.js';

/**
 * Repayments and closing (README sec. 3). Recording and reversing needs the
 * `repayment.manage` permission, which the owner and the Reviewer hold; closing
 * a transaction is owner-only. Reading goes through the transaction detail.
 */
@InternalStaffOnly()
@Controller('transactions/:transactionId')
export class RepaymentsController {
  constructor(private readonly repayments: RepaymentsService) {}

  @RequiresPermission('repayment.manage')
  @Post('positions/:positionId/repayments')
  record(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('positionId') positionId: string,
    @Body() dto: RecordRepaymentDto,
  ): Promise<RepaymentEntryView> {
    return this.repayments.record(request.user!, transactionId, positionId, dto);
  }

  @RequiresPermission('repayment.manage')
  @Post('positions/:positionId/repayments/:repaymentId/reverse')
  reverse(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Param('positionId') positionId: string,
    @Param('repaymentId') repaymentId: string,
    @Body() dto: ReverseRepaymentDto,
  ): Promise<RepaymentEntryView> {
    return this.repayments.reverse(request.user!, transactionId, positionId, repaymentId, dto);
  }

  @InternalOwnerOnly()
  @Post('close')
  @HttpCode(200)
  close(
    @Req() request: Request,
    @Param('transactionId') transactionId: string,
    @Body() dto: VersionDto,
  ): Promise<TransactionDetailView> {
    return this.repayments.close(request.user!, transactionId, dto.version);
  }
}
