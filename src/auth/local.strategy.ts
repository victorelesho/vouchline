import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-local';
import type { AuthenticatedUser } from './access/session-access.js';
import { AuthService } from './auth.service.js';

/** Email and password sign-in (`passport-local`). */
@Injectable()
export class LocalStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly auth: AuthService) {
    super({ usernameField: 'email', passwordField: 'password' });
  }

  validate(email: unknown, password: unknown): Promise<AuthenticatedUser> {
    return this.auth.validateCredentials(email, password);
  }
}
