import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { MilestoneKind } from './milestone-kind.enum.js';

/**
 * A dated step in a transaction's plan. Whether it was met is never entered
 * here: a milestone is met only when a published report marks it met (R37),
 * which is added with monitoring reports. Archived, never deleted.
 */
@Schema({ collection: 'milestones', timestamps: true })
export class Milestone {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, enum: Object.values(MilestoneKind), required: true, immutable: true })
  kind: MilestoneKind;

  // A calendar date (CLAUDE.md sec. 5.8): midnight UTC.
  @Prop({ type: Date, required: true })
  dueDate: Date;

  @Prop({ type: Date, default: null })
  archivedDateTime: Date | null;
}

export type MilestoneDocument = HydratedDocument<Milestone>;
export const MilestoneSchema = SchemaFactory.createForClass(Milestone);

const live = (kind: MilestoneKind) => ({ archivedDateTime: { $type: 'null' }, kind });

// At most one live procurement milestone and one live sale milestone per transaction.
MilestoneSchema.index(
  { _transactionId: 1 },
  { name: 'one_live_procurement', unique: true, partialFilterExpression: live(MilestoneKind.Procurement) },
);
MilestoneSchema.index(
  { _transactionId: 1 },
  { name: 'one_live_sale', unique: true, partialFilterExpression: live(MilestoneKind.Sale) },
);
MilestoneSchema.index({ _transactionId: 1, dueDate: 1, _id: 1 });
