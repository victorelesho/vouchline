import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { RATE_LIMITED_CODE } from './rate-limit.constants.js';

/**
 * The rate-limit guard, answering with the same error shape as the rest of the
 * API (a machine-readable `code`). The Retry-After header is set by the base
 * guard.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override throwThrottlingException(): Promise<void> {
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: RATE_LIMITED_CODE,
        message: 'Too many attempts. Please wait a while and try again.',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
