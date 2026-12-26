import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { ReportActor, ReportActorSchema } from '../reports/monitoring-report.schema.js';
import { RecommendationStatus } from './alert-risk-type.enum.js';

/** What Vouchline asks the investee to do (R35). Visible to the investee and the investors in the transaction (R27). */
@Schema({ collection: 'recommendations', timestamps: true })
export class Recommendation {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  text: string;

  // A calendar date (CLAUDE.md sec. 5.8): midnight UTC. Optional.
  @Prop({ type: Date, default: null })
  dueDate: Date | null;

  @Prop({ type: String, enum: Object.values(RecommendationStatus), required: true, default: RecommendationStatus.Open })
  status: RecommendationStatus;

  @Prop({ type: ReportActorSchema, required: true, immutable: true })
  createdBy: ReportActor;

  @Prop({ type: ReportActorSchema, default: null })
  doneBy: ReportActor | null;

  @Prop({ type: Date, default: null })
  archivedDateTime: Date | null;
}

export type RecommendationDocument = HydratedDocument<Recommendation>;
export const RecommendationSchema = SchemaFactory.createForClass(Recommendation);

RecommendationSchema.index({ _transactionId: 1, _id: -1 });
