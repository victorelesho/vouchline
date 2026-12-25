import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { OrganizationDomain } from './organization-domain.enum.js';
import { OrganizationStatus } from './organization-status.enum.js';

@Schema({ collection: 'organizations', timestamps: true })
export class Organization {
  @Prop({ type: String, required: true, trim: true })
  name: string;

  // `immutable`: the domain never changes once the organization exists.
  @Prop({
    type: String,
    enum: Object.values(OrganizationDomain),
    required: true,
    immutable: true,
  })
  domain: OrganizationDomain;

  @Prop({
    type: String,
    enum: Object.values(OrganizationStatus),
    required: true,
    default: OrganizationStatus.Active,
  })
  status: OrganizationStatus;
}

export type OrganizationDocument = HydratedDocument<Organization>;
export const OrganizationSchema = SchemaFactory.createForClass(Organization);

// Names are unique regardless of case, so two organizations never look alike.
OrganizationSchema.index(
  { name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } },
);
