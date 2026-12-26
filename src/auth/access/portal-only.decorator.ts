import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { OrganizationDomain } from '../../entities/domains/organizations/organization-domain.enum.js';
import { SessionAuthGuard } from '../session-auth.guard.js';
import { PORTAL_DOMAIN_KEY, PortalDomainGuard } from './portal-domain.guard.js';

export { PORTAL_DOMAIN_KEY };

const portalOnly = (domain: OrganizationDomain) =>
  applyDecorators(UseGuards(SessionAuthGuard, PortalDomainGuard), SetMetadata(PORTAL_DOMAIN_KEY, domain));

/** Routes for the investor portal: only users of an investor organization pass (R1). */
export const InvestorOnly = () => portalOnly(OrganizationDomain.Investor);

/** Routes for the investee portal: only users of an investee organization pass (R2). */
export const InvesteeOnly = () => portalOnly(OrganizationDomain.Investee);
