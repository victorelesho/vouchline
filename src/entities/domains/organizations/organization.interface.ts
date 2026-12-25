import type { Types } from 'mongoose';
import type { OrganizationDomain } from './organization-domain.enum.js';
import type { OrganizationStatus } from './organization-status.enum.js';

export interface IOrganization {
  _id: Types.ObjectId;
  name: string;
  domain: OrganizationDomain;
  status: OrganizationStatus;
  createdAt: Date;
  updatedAt: Date;
}
