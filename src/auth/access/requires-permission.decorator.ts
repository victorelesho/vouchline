import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import type { Permission } from '../../entities/permissions/permission-registry.js';
import { SessionAuthGuard } from '../session-auth.guard.js';
import { PermissionGuard, REQUIRED_PERMISSION_KEY } from './permission.guard.js';

export { REQUIRED_PERMISSION_KEY };

/**
 * Actions an owner may hand to staff through a role. The permission is named
 * through the registry's type, never as a loose string (backend.md 6.14).
 * Owner-only actions use `@InternalOwnerOnly()` instead.
 */
export const RequiresPermission = (permission: Permission) =>
  applyDecorators(
    UseGuards(SessionAuthGuard, PermissionGuard),
    SetMetadata(REQUIRED_PERMISSION_KEY, permission),
  );
