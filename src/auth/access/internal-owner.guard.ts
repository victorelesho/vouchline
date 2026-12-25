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
 * Lets a request through only for the owner of the Vouchline (INTERNAL)
 * organization. Owners of investor and investee organizations are owners too,
 * but only of their own organization, so they never pass (CLAUDE.md sec. 5.6).
 *
 * Both facts are fixed for life (an owner stays the owner, an organization
 * never changes domain), so the session snapshot is always right. Removing
 * access is done by deactivating, which ends the sessions at once.
 *
 * Use it through `@InternalOwnerOnly()`, which also requires a session.
 */
@Injectable()
export class InternalOwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const access = context.switchToHttp().getRequest<Request>().user?.access;
    if (access?.isOwner === true && access.domain === OrganizationDomain.Internal) {
      return true;
    }
    throw new ForbiddenException({
      statusCode: 403,
      code: AuthErrorCode.Forbidden,
      message: 'You do not have access to this.',
    });
  }
}
