import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { permissionsOutsideDomain } from '../../permissions/permission-domain.js';
import { OrganizationDomain } from '../organizations/organization-domain.enum.js';
import { RoleCode } from './role-code.enum.js';

@Schema({ collection: 'roles', timestamps: true })
export class Role {
  @Prop({
    type: String,
    enum: Object.values(RoleCode),
    required: true,
    unique: true,
  })
  code: RoleCode;

  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({
    type: String,
    enum: Object.values(OrganizationDomain),
    required: true,
    immutable: true,
  })
  domain: OrganizationDomain;

  // Permission keys; every one must belong to the registry and to `domain`.
  @Prop({ type: [String], required: true, default: [] })
  permissions: string[];
}

export type RoleDocument = HydratedDocument<Role>;
export const RoleSchema = SchemaFactory.createForClass(Role);

// A role may never hold a permission outside its domain (backend.md 6.14).
RoleSchema.path('permissions').validate(function (this: RoleDocument) {
  return permissionsOutsideDomain(this.permissions, this.domain).length === 0;
}, 'A role can only hold permissions that apply to its domain.');
