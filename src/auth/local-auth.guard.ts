import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { AuthErrorCode } from './auth.constants.js';

/**
 * Runs the email and password check. A failure from our own service already
 * carries the standard error. When `passport-local` rejects a request on its
 * own (no email or password at all) there is no user and no error, so the
 * same standard error is returned: every failure looks the same.
 */
@Injectable()
export class LocalAuthGuard extends AuthGuard('local') {
  override handleRequest<TUser>(err: unknown, user: TUser | false): TUser {
    if (err) throw err;
    if (!user) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: AuthErrorCode.InvalidCredentials,
        message: 'Incorrect email or password.',
      });
    }
    return user;
  }
}
