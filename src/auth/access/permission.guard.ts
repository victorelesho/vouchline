import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Permission } from '../../entities/permissions/permission-registry.js';
import { AuthErrorCode } from '../auth.constants.js';

/** The permission a route asks for. Read by the guard and by tests. */
export const REQUIRED_PERMISSION_KEY = 'access:required-permission';

/**
 * Lets a request through only if the signed-in user holds the permission the
 * route asks for (backend.md 6.14). The session carries the effective
 * permissions, already limited to the organization's domain and refreshed
 * every few minutes, so an owner holds all of their domain's and a role holder
 * only their role's. Use it through `@RequiresPermission(...)`.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission | undefined>(
      REQUIRED_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );
    const access = context.switchToHttp().getRequest<Request>().user?.access;
    if (required && access?.permissions.includes(required)) return true;
    throw new ForbiddenException({
      statusCode: 403,
      code: AuthErrorCode.Forbidden,
      message: 'You do not have access to this.',
    });
  }
}
