import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthErrorCode } from './auth.constants.js';

/** Lets a request through only if it carries a valid signed-in session. */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (!request.isAuthenticated()) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: AuthErrorCode.Unauthenticated,
        message: 'Please sign in.',
      });
    }
    return true;
  }
}
