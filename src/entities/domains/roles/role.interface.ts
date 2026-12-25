import type { Types } from 'mongoose';
import type { Permission } from '../../permissions/permission-registry.js';
import type { OrganizationDomain } from '../organizations/organization-domain.enum.js';
import type { RoleCode } from './role-code.enum.js';

export interface IRole {
  _id: Types.ObjectId;
  code: RoleCode;
  name: string;
  domain: OrganizationDomain;
  permissions: Permission[];
  createdAt: Date;
  updatedAt: Date;
}
