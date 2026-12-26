import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { SessionAuthGuard } from '../session-auth.guard.js';
import { InternalStaffGuard } from './internal-staff.guard.js';

/** Marks a controller as for Vouchline staff; a test checks the routes that carry it. */
export const INTERNAL_STAFF_ONLY_KEY = 'access:internal-staff-only';

/**
 * Reads open to every active member of the Vouchline organization (owner,
 * Monitoring Officer or Reviewer). Investor and investee users never pass:
 * they see their own records through their own portal routes (R1, R2).
 */
export const InternalStaffOnly = () =>
  applyDecorators(
    UseGuards(SessionAuthGuard, InternalStaffGuard),
    SetMetadata(INTERNAL_STAFF_ONLY_KEY, true),
  );
