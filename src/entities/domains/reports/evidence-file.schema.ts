import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { EvidenceFileType } from '../../file-storage/evidence-file-type.enum.js';
import { ReportActor, ReportActorSchema } from './monitoring-report.schema.js';

/**
 * A piece of evidence: the record of one stored file. The file itself lives in the file store, under a
 * private key, and is only ever read through the backend after an access check. Archived, never
 * deleted: the file stays in storage with its record, so nothing is left without an owner.
 */
@Schema({ collection: 'evidence_files', timestamps: true })
export class EvidenceFile {
  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _transactionId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, immutable: true })
  _reportId: Types.ObjectId;

  // The name the uploader gave it, for display only.
  @Prop({ type: String, required: true, immutable: true })
  fileName: string;

  @Prop({ type: String, enum: Object.values(EvidenceFileType), required: true, immutable: true })
  contentType: EvidenceFileType;

  @Prop({ type: Number, required: true, immutable: true })
  sizeBytes: number;

  @Prop({ type: String, required: true, immutable: true })
  storageKey: string;

  @Prop({ type: ReportActorSchema, required: true, immutable: true })
  uploadedBy: ReportActor;

  @Prop({ type: Date, default: null })
  archivedDateTime: Date | null;
}

export type EvidenceFileDocument = HydratedDocument<EvidenceFile>;
export const EvidenceFileSchema = SchemaFactory.createForClass(EvidenceFile);

EvidenceFileSchema.index({ _reportId: 1, _id: 1 });
EvidenceFileSchema.index({ _transactionId: 1, _id: 1 });
