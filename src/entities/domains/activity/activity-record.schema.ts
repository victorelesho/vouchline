import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { ActivityAction } from './activity-action.enum.js';

/**
 * One line of the activity history (R42). The history can only grow: records
 * are never edited or deleted, which the hooks below enforce for every
 * Mongoose write path other than inserting.
 */
@Schema({ collection: 'activity_records', timestamps: { createdAt: true, updatedAt: false } })
export class ActivityRecord {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _userId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _organizationId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(ActivityAction), required: true, immutable: true })
  action: ActivityAction;

  // Who or what the action was done to. A removed invitation leaves this pointing at nobody.
  @Prop({ type: Types.ObjectId, immutable: true })
  _targetUserId?: Types.ObjectId;

  @Prop({ type: Types.ObjectId, immutable: true })
  _targetOrganizationId?: Types.ObjectId;

  // The transaction a change belongs to, so the history can be filtered by transaction (R42).
  @Prop({ type: Types.ObjectId, immutable: true })
  _targetTransactionId?: Types.ObjectId;

  @Prop({ type: Date, required: true, immutable: true })
  occurredDateTime: Date;
}

export type ActivityRecordDocument = HydratedDocument<ActivityRecord>;
export const ActivityRecordSchema = SchemaFactory.createForClass(ActivityRecord);

// The history is read by person and by date (R42).
ActivityRecordSchema.index({ _userId: 1, occurredDateTime: -1, _id: -1 });
ActivityRecordSchema.index({ occurredDateTime: -1, _id: -1 });
ActivityRecordSchema.index({ _targetUserId: 1, _id: -1 }, { sparse: true });
ActivityRecordSchema.index({ _targetTransactionId: 1, _id: -1 }, { sparse: true });

export const ACTIVITY_HISTORY_IS_INSERT_ONLY = 'The activity history is insert-only.';

function refuse(): never {
  throw new Error(ACTIVITY_HISTORY_IS_INSERT_ONLY);
}

ActivityRecordSchema.pre(
  [
    'updateOne',
    'updateMany',
    'replaceOne',
    'findOneAndUpdate',
    'findOneAndReplace',
    'findOneAndDelete',
    'deleteOne',
    'deleteMany',
  ],
  refuse,
);
ActivityRecordSchema.pre('bulkWrite', refuse);
// Saving an existing record would be an edit; only new records may be saved.
ActivityRecordSchema.pre('save', function () {
  if (!this.isNew) refuse();
});
ActivityRecordSchema.pre('deleteOne', { document: true, query: false }, refuse);
