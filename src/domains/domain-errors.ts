import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';

/** Machine-readable codes for the owner's management actions, handled by every client. */
export enum DomainErrorCode {
  /** The record does not exist, or is not one this person may manage (R6): the answer is the same. */
  ResourceNotFound = 'RESOURCE_NOT_FOUND',
  EmailAlreadyRegistered = 'EMAIL_ALREADY_REGISTERED',
  OrganizationNameTaken = 'ORGANIZATION_NAME_TAKEN',
  /** The record is not in a state where this action applies (for example resending to an active user). */
  InvalidState = 'INVALID_STATE',
  /** R55: the Vouchline owner account cannot be deactivated or demoted. */
  OwnerAccountProtected = 'OWNER_ACCOUNT_PROTECTED',
  InvalidRole = 'INVALID_ROLE',
  /** Someone else changed the record since the screen loaded it. Reload and try again. */
  StaleRecord = 'STALE_RECORD',
  /** A typed amount, volume or date could not be accepted (see the message). */
  InvalidInput = 'INVALID_INPUT',
  /** R8: whoever wrote or changed a report cannot verify or publish it. */
  SelfReview = 'SELF_REVIEW',
}

export const notFound = () =>
  new NotFoundException({
    statusCode: 404,
    code: DomainErrorCode.ResourceNotFound,
    message: 'Not found.',
  });

export const invalidState = (message: string) =>
  new ConflictException({ statusCode: 409, code: DomainErrorCode.InvalidState, message });

export const staleRecord = () =>
  new ConflictException({
    statusCode: 409,
    code: DomainErrorCode.StaleRecord,
    message: 'Someone else changed this just now. Reload it and try again.',
  });

export const invalidInput = (message: string) =>
  new BadRequestException({ statusCode: 400, code: DomainErrorCode.InvalidInput, message });

export const selfReview = () =>
  new ForbiddenException({
    statusCode: 403,
    code: DomainErrorCode.SelfReview,
    message: 'You wrote or changed this report, so someone else must verify and publish it.',
  });

export const ownerProtected = () =>
  new ConflictException({
    statusCode: 409,
    code: DomainErrorCode.OwnerAccountProtected,
    message: 'The owner account cannot be deactivated or have its role changed.',
  });

const DUPLICATE_KEY = 11000;

/**
 * Turns the database's "already exists" error into the matching 409, so the
 * unique indexes (not a racy pre-check) decide who wins when two requests
 * arrive together. Any other error is returned unchanged.
 */
export function translateDuplicate(error: unknown): unknown {
  const failure = error as { code?: number; keyPattern?: Record<string, unknown> };
  if (failure?.code !== DUPLICATE_KEY || !failure.keyPattern) return error;
  if ('email' in failure.keyPattern) {
    return new ConflictException({
      statusCode: 409,
      code: DomainErrorCode.EmailAlreadyRegistered,
      message: 'An account with this email already exists.',
    });
  }
  if ('name' in failure.keyPattern) {
    return new ConflictException({
      statusCode: 409,
      code: DomainErrorCode.OrganizationNameTaken,
      message: 'An organization with this name already exists.',
    });
  }
  if ('_investorOrganizationId' in failure.keyPattern) {
    return invalidState('This investor already holds a position in this transaction.');
  }
  if ('_organizationId' in failure.keyPattern) {
    return invalidState('This organization already has an owner account.');
  }
  return error;
}
