import type { OrganizationDomain } from '../../entities/domains/organizations/organization-domain.enum.js';
import type { Permission } from '../../entities/permissions/permission-registry.js';

/**
 * What the session remembers about a signed-in user: display data and the
 * effective permissions, with when they were computed (backend.md 6.14).
 * Stored in the session as plain JSON, so the time is an ISO string with `Z`.
 */
export interface SessionAccess {
  firstName: string;
  middleName?: string;
  lastName: string;
  email: string;
  roleName?: string;
  isOwner: boolean;
  _organizationId: string;
  organizationName: string;
  domain: OrganizationDomain;
  permissions: Permission[];
  permissionsComputedDateTime: string;
}

/** The signed-in user as request handlers see it (`req.user`). */
export interface AuthenticatedUser {
  _userId: string;
  access: SessionAccess;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    // Passport's `req.user` is our authenticated user.
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface User extends AuthenticatedUser {}
  }
}

declare module 'express-session' {
  interface SessionData {
    access?: SessionAccess;
    /** When this session was created (ISO, with `Z`). Lets a password change end older sessions. */
    signedInDateTime?: string;
  }
}
