import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { EntitiesModule } from '../../entities/entities.module.js';
import { FileStorageModule } from '../../file-storage/file-storage.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { AgreementsController } from './agreements.controller.js';
import { AgreementsService } from './agreements.service.js';
import { MyTransactionsController, PortfolioController } from './portal.controllers.js';
import { PortalService } from './portal.service.js';
import { RepaymentReader } from './repayment-reader.service.js';
import { RepaymentsController } from './repayments.controller.js';
import { RepaymentsService } from './repayments.service.js';
import { EvidenceService } from './reports/evidence.service.js';
import { MyReportsController, PortfolioReportsController } from './reports/portal-reports.controllers.js';
import { ReportsController } from './reports/reports.controller.js';
import { ReportsService } from './reports/reports.service.js';
import { VerificationReader } from './reports/verification-reader.service.js';
import { ScheduleReader } from './schedule-reader.service.js';
import { SchedulesController } from './schedules.controller.js';
import { SchedulesService } from './schedules.service.js';
import { TransactionsController } from './transactions.controller.js';
import { TransactionsService } from './transactions.service.js';

@Module({
  imports: [ActivityModule, AuthModule, EntitiesModule, FileStorageModule],
  controllers: [
    TransactionsController,
    SchedulesController,
    RepaymentsController,
    AgreementsController,
    PortfolioController,
    MyTransactionsController,
    ReportsController,
    PortfolioReportsController,
    MyReportsController,
  ],
  // Exported for the sample-data loader, which enters records through the same services as real ones.
  exports: [TransactionsService, SchedulesService, RepaymentsService, AgreementsService],
  providers: [
    TransactionsService,
    SchedulesService,
    ScheduleReader,
    VerificationReader,
    ReportsService,
    EvidenceService,
    RepaymentsService,
    RepaymentReader,
    AgreementsService,
    PortalService,
  ],
})
export class TransactionsModule {}
