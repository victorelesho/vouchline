import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Organization,
  OrganizationSchema,
} from './domains/organizations/organization.schema.js';
import {
  Agreement,
  AgreementSchema,
} from './domains/agreements/agreement.schema.js';
import {
  Instalment,
  InstalmentSchema,
} from './domains/schedules/instalment.schema.js';
import { Milestone, MilestoneSchema } from './domains/schedules/milestone.schema.js';
import {
  MonitoringDate,
  MonitoringDateSchema,
} from './domains/schedules/monitoring-date.schema.js';
import {
  RepaymentEntry,
  RepaymentEntrySchema,
} from './domains/repayments/repayment-entry.schema.js';
import { Role, RoleSchema } from './domains/roles/role.schema.js';
import { User, UserSchema } from './domains/users/user.schema.js';
import {
  Position,
  PositionSchema,
} from './domains/transactions/position.schema.js';
import {
  Transaction,
  TransactionSchema,
} from './domains/transactions/transaction.schema.js';
import { OneTimeCode, OneTimeCodeSchema } from './otp/one-time-code.schema.js';
import {
  ActivityRecord,
  ActivityRecordSchema,
} from './domains/activity/activity-record.schema.js';

import { Alert, AlertSchema } from './domains/alerts/alert.schema.js';
import { Recommendation, RecommendationSchema } from './domains/alerts/recommendation.schema.js';
import { CommodityPrice, CommodityPriceSchema } from './domains/prices/commodity-price.schema.js';
import { CommodityReferencePrice, CommodityReferencePriceSchema } from './domains/prices/commodity-reference-price.schema.js';
import { PriceObservation, PriceObservationSchema } from './domains/prices/price-observation.schema.js';
import { ExchangeRate, ExchangeRateSchema } from './domains/prices/exchange-rate.schema.js';
import { EvidenceFile, EvidenceFileSchema } from './domains/reports/evidence-file.schema.js';
import { MonitoringReport, MonitoringReportSchema } from './domains/reports/monitoring-report.schema.js';

const SCHEMAS = MongooseModule.forFeature([
  { name: Organization.name, schema: OrganizationSchema },
  { name: Role.name, schema: RoleSchema },
  { name: RepaymentEntry.name, schema: RepaymentEntrySchema },
  { name: Milestone.name, schema: MilestoneSchema },
  { name: MonitoringDate.name, schema: MonitoringDateSchema },
  { name: Instalment.name, schema: InstalmentSchema },
  { name: User.name, schema: UserSchema },
  { name: OneTimeCode.name, schema: OneTimeCodeSchema },
  { name: ActivityRecord.name, schema: ActivityRecordSchema },
  { name: Transaction.name, schema: TransactionSchema },
  { name: Position.name, schema: PositionSchema },
  { name: Agreement.name, schema: AgreementSchema },
  { name: MonitoringReport.name, schema: MonitoringReportSchema },
  { name: EvidenceFile.name, schema: EvidenceFileSchema },
  { name: Alert.name, schema: AlertSchema },
  { name: CommodityPrice.name, schema: CommodityPriceSchema },
  { name: ExchangeRate.name, schema: ExchangeRateSchema },
  { name: PriceObservation.name, schema: PriceObservationSchema },
  { name: CommodityReferencePrice.name, schema: CommodityReferencePriceSchema },
  { name: Recommendation.name, schema: RecommendationSchema },
]);

/** Registers and exports the schemas of all entities. */
@Module({ imports: [SCHEMAS], exports: [SCHEMAS] })
export class EntitiesModule {}
