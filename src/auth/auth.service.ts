import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { UserStatus } from '../entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../entities/domains/users/user.schema.js';
import { CURRENCY_EXPONENT } from '../money/currency.js';
import { BUSINESS_TIMEZONE } from '../time/business-timezone.js';
import { AccessService } from './access/access.service.js';
import type { AuthenticatedUser } from './access/session-access.js';
import { AuthErrorCode } from './auth.constants.js';
import {
  MAX_PASSWORD_LENGTH,
  PasswordHasher,
} from './password/password-hasher.js';

const MAX_EMAIL_LENGTH = 254;

/** What clients get after sign-in or when they ask who is signed in. */
export interface SessionView {
  firstName: string;
  middleName?: string;
  lastName: string;
  email: string;
  roleName?: string;
  isOwner: boolean;
  organization: { name: string; domain: string };
  permissions: string[];
  businessTimezone: string;
  /** Digits after the decimal point for each currency, so clients show amounts without hard-coding them. */
  currencyExponents: Record<string, number>;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly passwords: PasswordHasher,
    private readonly access: AccessService,
  ) {}

  /**
   * Checks an email and password. Every failure looks the same (no account,
   * wrong password, not active, organization archived) so a response never
   * reveals whether an account exists (backend.md 6.3).
   *
   * Inputs are `unknown` on purpose: the passport strategy reads the request
   * body before any validation pipe runs, so anything could arrive here, such
   * as an object like `{ "$ne": null }` that must never reach a query.
   */
  async validateCredentials(
    email: unknown,
    password: unknown,
  ): Promise<AuthenticatedUser> {
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      email.length === 0 ||
      email.length > MAX_EMAIL_LENGTH ||
      password.length === 0 ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      throw this.invalidCredentials();
    }

    const user = await this.users
      .findOne({ email: email.trim().toLowerCase() })
      .select('+passwordHash');

    if (!user?.passwordHash) {
      await this.passwords.verifyAgainstNothing(password);
      throw this.invalidCredentials();
    }
    const passwordMatches = await this.passwords.verify(password, user.passwordHash);
    if (!passwordMatches || user.status !== UserStatus.Active) {
      throw this.invalidCredentials();
    }

    const userId = user._id.toHexString();
    const access = await this.access.load(userId);
    if (!access) throw this.invalidCredentials();
    return { _userId: userId, access };
  }

  toSessionView(user: AuthenticatedUser): SessionView {
    const { access } = user;
    return {
      firstName: access.firstName,
      ...(access.middleName ? { middleName: access.middleName } : {}),
      lastName: access.lastName,
      email: access.email,
      ...(access.roleName ? { roleName: access.roleName } : {}),
      isOwner: access.isOwner,
      organization: { name: access.organizationName, domain: access.domain },
      permissions: access.permissions,
      businessTimezone: BUSINESS_TIMEZONE,
      currencyExponents: { ...CURRENCY_EXPONENT },
    };
  }

  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException({
      statusCode: 401,
      code: AuthErrorCode.InvalidCredentials,
      message: 'Incorrect email or password.',
    });
  }
}
