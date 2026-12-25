import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { SessionAuthGuard } from '../session-auth.guard.js';
import { InternalOwnerGuard } from './internal-owner.guard.js';

/** Marks a controller or route as owner-only; a test checks that every owner controller carries it. */
export const INTERNAL_OWNER_ONLY_KEY = 'access:internal-owner-only';

/**
 * Owner-only actions (README: "Who can do what", R50 to R56): the signed-in
 * user must be the owner of the Vouchline organization. These are never
 * permissions, so no role can be given them (CLAUDE.md sec. 5.6).
 */
export const InternalOwnerOnly = () =>
  applyDecorators(
    UseGuards(SessionAuthGuard, InternalOwnerGuard),
    SetMetadata(INTERNAL_OWNER_ONLY_KEY, true),
  );
