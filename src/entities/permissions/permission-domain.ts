import type { OrganizationDomain } from '../domains/organizations/organization-domain.enum.js';
import {
  PERMISSION_REGISTRY,
  type Permission,
  type PermissionRegistry,
} from './permission-registry.js';

/**
 * The one function that answers "which permissions apply to this domain"
 * (backend.md 6.14). The permission list sent to role screens, the validation
 * of a role's permissions and the effective-permission computation all use it.
 * The registry parameter exists so tests can check how it treats bad entries.
 */
export function permissionsForDomain(
  domain: OrganizationDomain,
  registry: PermissionRegistry = PERMISSION_REGISTRY,
): Permission[] {
  return Object.entries(registry)
    .filter(([, definition]) => definition.scope.includes(domain))
    .map(([key]) => key as Permission);
}

/** Permissions listed with their descriptions, for owners choosing a role. */
export function describePermissionsForDomain(
  domain: OrganizationDomain,
  registry: PermissionRegistry = PERMISSION_REGISTRY,
): { permission: Permission; description: string }[] {
  return permissionsForDomain(domain, registry).map((permission) => ({
    permission,
    description: registry[permission].description,
  }));
}

/**
 * What a user may do: an owner holds every permission of the organization's
 * domain; anyone else holds their role's permissions, limited to that domain.
 * A permission whose scope no longer includes the domain grants nothing.
 */
export function effectivePermissions(
  input: {
    domain: OrganizationDomain;
    isOwner: boolean;
    rolePermissions: readonly string[];
  },
  registry: PermissionRegistry = PERMISSION_REGISTRY,
): Permission[] {
  const allowed = permissionsForDomain(input.domain, registry);
  if (input.isOwner) return allowed;
  return allowed.filter((permission) =>
    input.rolePermissions.includes(permission),
  );
}

/**
 * Returns the permissions that are not allowed for the domain (unknown keys
 * included). Empty means the whole list is acceptable.
 */
export function permissionsOutsideDomain(
  permissions: readonly string[],
  domain: OrganizationDomain,
  registry: PermissionRegistry = PERMISSION_REGISTRY,
): string[] {
  const allowed = new Set<string>(permissionsForDomain(domain, registry));
  return permissions.filter((permission) => !allowed.has(permission));
}
