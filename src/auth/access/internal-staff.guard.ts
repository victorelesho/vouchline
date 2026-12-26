import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { OrganizationDomain } from '../../entities/domains/organizations/organization-domain.enum.js';
import { AuthErrorCode } from '../auth.constants.js';

/**
 * Lets a request through only for a signed-in member of the Vouchline
 * (INTERNAL) organization, whatever their role. An organization never changes
 * domain, and deactivating a person ends their sessions, so the session
 * snapshot is always right. Use it through `@InternalStaffOnly()`.
 */
@Injectable()
export class InternalStaffGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const access = context.switchToHttp().getRequest<Request>().user?.access;
    if (access?.domain === OrganizationDomain.Internal) return true;
    throw new ForbiddenException({
      statusCode: 403,
      code: AuthErrorCode.Forbidden,
      message: 'You do not have access to this.',
    });
  }
}
