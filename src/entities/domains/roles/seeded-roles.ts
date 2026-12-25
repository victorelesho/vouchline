import type { Permission } from '../../permissions/permission-registry.js';
import { OrganizationDomain } from '../organizations/organization-domain.enum.js';
import { RoleCode } from './role-code.enum.js';

export interface SeededRole {
  code: RoleCode;
  name: string;
  domain: OrganizationDomain;
  permissions: Permission[];
}

/**
 * The permissions of each role follow the table in README sec. 3
 * ("Who can do what inside Vouchline"). The owner holds all of them.
 */
export const SEEDED_ROLES: readonly SeededRole[] = [
  {
    code: RoleCode.MonitoringOfficer,
    name: 'Monitoring Officer',
    domain: OrganizationDomain.Internal,
    permissions: ['transaction.manage', 'monitoring.record'],
  },
  {
    code: RoleCode.Reviewer,
    name: 'Reviewer',
    domain: OrganizationDomain.Internal,
    permissions: ['report.review', 'repayment.manage', 'alert.resolve'],
  },
];
