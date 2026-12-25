import { OrganizationDomain } from '../domains/organizations/organization-domain.enum.js';

export interface PermissionDefinition {
  /** The domains this permission applies to. Empty or unknown means nobody. */
  readonly scope: readonly OrganizationDomain[];
  /** Display text telling owners what a holder is able to do. */
  readonly description: string;
}

/**
 * The one permissions registry (backend.md 6.14). A permission key is written
 * here and nowhere else; code refers to permissions through the `Permission`
 * type derived from these keys.
 *
 * Only delegable actions belong here. Owner-only actions (managing
 * organizations, users, the team and access agreements, and closing a
 * transaction) are never permissions: they sit behind the owner guard.
 * R8 (nobody verifies a report they recorded) is enforced by the verification
 * logic, not by a permission.
 */
export const PERMISSION_REGISTRY = {
  'transaction.manage': {
    scope: [OrganizationDomain.Internal],
    description:
      'Create and edit transactions, investor positions and their schedules',
  },
  'monitoring.record': {
    scope: [OrganizationDomain.Internal],
    description:
      'Record monitoring exercises and findings, upload evidence and write recommendations',
  },
  'report.review': {
    scope: [OrganizationDomain.Internal],
    description: 'Return, verify and publish monitoring reports',
  },
  'repayment.manage': {
    scope: [OrganizationDomain.Internal],
    description: 'Record repayments and reverse them with a reason',
  },
  'alert.resolve': {
    scope: [OrganizationDomain.Internal],
    description: 'Resolve alerts and mark recommendations as done',
  },
} as const satisfies Record<string, PermissionDefinition>;

export type Permission = keyof typeof PERMISSION_REGISTRY;

export type PermissionRegistry = Readonly<Record<string, PermissionDefinition>>;
