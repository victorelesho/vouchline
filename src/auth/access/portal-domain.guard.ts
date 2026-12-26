import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { OrganizationDomain } from '../../entities/domains/organizations/organization-domain.enum.js';
import { AuthErrorCode } from '../auth.constants.js';

/** The organization type a portal route is for. Read by the guard and by tests. */
export const PORTAL_DOMAIN_KEY = 'access:portal-domain';

/**
 * Lets a request through only for a signed-in member of the organization type
 * the route is for: the organization type decides the portal (README sec. 4).
 * The type comes from the session and never from the request, and an
 * organization never changes type. Use it through `@InvestorOnly()` or
 * `@InvesteeOnly()`.
 */
@Injectable()
export class PortalDomainGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<OrganizationDomain | undefined>(PORTAL_DOMAIN_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const access = context.switchToHttp().getRequest<Request>().user?.access;
    if (required && access?.domain === required) return true;
    throw new ForbiddenException({
      statusCode: 403,
      code: AuthErrorCode.Forbidden,
      message: 'You do not have access to this.',
    });
  }
}
