import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { InvesteeOnly, InvestorOnly } from '../../auth/access/portal-only.decorator.js';
import { SearchSortQueryDto } from '../../pagination/page-query.dto.js';
import type { SkipLimitPage } from '../../pagination/skip-limit.js';
import {
  PortalService,
  type PortalSummaryView,
  type InvesteeTransactionDetailView,
  type InvestorTransactionDetailView,
  type InvestorTransactionView,
} from './portal.service.js';
import type { TransactionView } from './transaction-views.js';

/** The investor portal (README sec. 4): read only, and only what this investor holds under an agreement (R1, R4). */
@InvestorOnly()
@Controller('portfolio/transactions')
export class PortfolioController {
  constructor(private readonly portal: PortalService) {}

  /** Declared before ':id' so "summary" is never read as an id. */
  @Get('summary')
  summary(@Req() request: Request): Promise<PortalSummaryView> {
    return this.portal.investorSummary(request.user!);
  }

  @Get()
  list(@Req() request: Request, @Query() query: SearchSortQueryDto): Promise<SkipLimitPage<InvestorTransactionView>> {
    return this.portal.investorTransactions(request.user!, query);
  }

  @Get(':id')
  get(@Req() request: Request, @Param('id') id: string): Promise<InvestorTransactionDetailView> {
    return this.portal.investorTransaction(request.user!, id);
  }
}

/** The investee portal (README sec. 4): read only, and only the investee's own transactions (R2, R3). */
@InvesteeOnly()
@Controller('my/transactions')
export class MyTransactionsController {
  constructor(private readonly portal: PortalService) {}

  @Get('summary')
  summary(@Req() request: Request): Promise<PortalSummaryView> {
    return this.portal.investeeSummary(request.user!);
  }

  @Get()
  list(@Req() request: Request, @Query() query: SearchSortQueryDto): Promise<SkipLimitPage<TransactionView>> {
    return this.portal.investeeTransactions(request.user!, query);
  }

  @Get(':id')
  get(@Req() request: Request, @Param('id') id: string): Promise<InvesteeTransactionDetailView> {
    return this.portal.investeeTransaction(request.user!, id);
  }
}
