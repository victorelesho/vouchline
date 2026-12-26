import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';

/**
 * One scheduled monitoring visit. Explicit dates only, no recurrence. A visit
 * counts as done when a report exists for it, which comes with monitoring
 * reports. Archived, never deleted.
 */
@Schema({ collection: 'monitoring_dates', timestamps: true })
export class MonitoringDate {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  // A calendar date (CLAUDE.md sec. 5.8): midnight UTC.
  @Prop({ type: Date, required: true })
  scheduledDate: Date;

  @Prop({ type: Date, default: null })
  archivedDateTime: Date | null;
}

export type MonitoringDateDocument = HydratedDocument<MonitoringDate>;
export const MonitoringDateSchema = SchemaFactory.createForClass(MonitoringDate);

MonitoringDateSchema.index({ _transactionId: 1, scheduledDate: 1, _id: 1 });
