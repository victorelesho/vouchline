import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { FindingBasis } from './finding-basis.enum.js';
import { OPEN_REPORT_STATUSES, ReportStatus } from './report-status.enum.js';

/**
 * Who did something to a report, with their name as it was then. Names are copied so a published
 * version keeps the original even if the person changes later (README sec. 7, R14).
 */
@Schema({ _id: false })
export class ReportActor {
  @Prop({ type: Types.ObjectId, required: true })
  _userId: Types.ObjectId;

  @Prop({ type: String, required: true })
  firstName: string;

  @Prop({ type: String })
  middleName?: string;

  @Prop({ type: String, required: true })
  lastName: string;

  @Prop({ type: Date, required: true })
  occurredDateTime: Date;
}
export const ReportActorSchema = SchemaFactory.createForClass(ReportActor);

/** One thing the visit found, and what it rests on (R9). */
@Schema()
export class Finding {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  statement: string;

  @Prop({ type: String, enum: Object.values(FindingBasis), required: true })
  basis: FindingBasis;

  // Whole kilograms the finding says exist, when it speaks of a volume (R33).
  @Prop({ type: Number, default: null })
  volumeKilograms: number | null;

  // Whether this finding says procurement is complete (R37).
  @Prop({ type: Boolean, default: false })
  procurementComplete: boolean;

  // Milestones this finding says were met (R37).
  @Prop({ type: [Types.ObjectId], default: [] })
  milestoneIds: Types.ObjectId[];

  // The evidence that supports this finding (R11).
  @Prop({ type: [Types.ObjectId], default: [] })
  evidenceIds: Types.ObjectId[];
}
export const FindingSchema = SchemaFactory.createForClass(Finding);

/** Why a verified report went back to draft (R7). */
@Schema({ _id: false })
export class ReportReturn {
  @Prop({ type: String, required: true })
  reason: string;

  @Prop({ type: ReportActorSchema, required: true })
  by: ReportActor;
}
export const ReportReturnSchema = SchemaFactory.createForClass(ReportReturn);

/**
 * One version of a monitoring report (R7, R13). A visit's report starts as version 1; an amendment is a
 * new version of the same report (`_reportId`). A published version is never edited, and earlier
 * versions stay readable. Archived, never deleted.
 */
@Schema({ collection: 'monitoring_reports', timestamps: true })
export class MonitoringReport {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  // The id of the first version: every version of one report shares it.
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _reportId: Types.ObjectId;

  @Prop({ type: Number, required: true, immutable: true, min: 1 })
  versionNumber: number;

  // A calendar date (CLAUDE.md sec. 5.8): midnight UTC.
  @Prop({ type: Date, required: true })
  visitDate: Date;

  // The scheduled monitoring date this report answers, if any.
  @Prop({ type: Types.ObjectId, default: null })
  _monitoringDateId: Types.ObjectId | null;

  @Prop({ type: String, default: '', trim: true })
  summary: string;

  @Prop({ type: [FindingSchema], default: [] })
  findings: Finding[];

  @Prop({ type: String, enum: Object.values(ReportStatus), required: true })
  status: ReportStatus;

  // Everyone who wrote or changed this version. None of them may verify or publish it (R8).
  @Prop({ type: [Types.ObjectId], default: [] })
  contributorIds: Types.ObjectId[];

  @Prop({ type: ReportActorSchema, required: true, immutable: true })
  recordedBy: ReportActor;

  @Prop({ type: ReportActorSchema, default: null })
  verifiedBy: ReportActor | null;

  @Prop({ type: ReportActorSchema, default: null })
  publishedBy: ReportActor | null;

  @Prop({ type: [ReportReturnSchema], default: [] })
  returns: ReportReturn[];

  // Why a later version exists (R13).
  @Prop({ type: String, default: null, immutable: true })
  amendmentReason: string | null;

  @Prop({ type: Date, default: null })
  archivedDateTime: Date | null;
}

export type MonitoringReportDocument = HydratedDocument<MonitoringReport>;
export const MonitoringReportSchema = SchemaFactory.createForClass(MonitoringReport);

MonitoringReportSchema.index({ _reportId: 1, versionNumber: 1 }, { unique: true });
// One version at a time is being worked on for a report: no two open amendments (R13).
MonitoringReportSchema.index(
  { _reportId: 1 },
  {
    name: 'one_open_version',
    unique: true,
    partialFilterExpression: { status: { $in: OPEN_REPORT_STATUSES }, archivedDateTime: { $type: 'null' } },
  },
);
MonitoringReportSchema.index({ _transactionId: 1, status: 1, visitDate: -1, _id: -1 });
MonitoringReportSchema.index({ status: 1, archivedDateTime: 1, _id: -1 });
