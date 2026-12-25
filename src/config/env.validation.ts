import 'reflect-metadata';
import { MIN_PASSWORD_LENGTH } from '../auth/password/password-hasher.js';
import { plainToInstance } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum AppEnvironment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

/**
 * Every variable is required in every environment (CLAUDE.md sec. 5.5): no
 * fallbacks in code and no default credentials. Keep `sample.env` in step.
 */
export class EnvironmentVariables {
  @IsEnum(AppEnvironment)
  APP_ENV: AppEnvironment;

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number;

  @Matches(/^mongodb(\+srv)?:\/\/.+/)
  MONGODB_URI: string;

  @Matches(/^rediss?:\/\/.+/)
  REDIS_URL: string;

  @IsString()
  @MinLength(32)
  SESSION_SECRET: string;

  @IsInt()
  @Min(60)
  SESSION_TTL_SECONDS: number;

  @IsUrl({ require_tld: false, require_protocol: true, protocols: ['http', 'https'] })
  WEB_ORIGIN: string;

  @IsString()
  @IsNotEmpty()
  COOKIE_DOMAIN: string;

  @IsEmail()
  OWNER_EMAIL: string;

  // R49: passwords are at least MIN_PASSWORD_LENGTH characters (one value, shared with every password check).
  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH)
  OWNER_PASSWORD: string;

  @IsString()
  @IsNotEmpty()
  OWNER_FIRST_NAME: string;

  @IsString()
  @IsNotEmpty()
  OWNER_LAST_NAME: string;

  @IsString()
  @IsNotEmpty()
  OWNER_PHONE_NUMBER: string;

  @IsString()
  @IsNotEmpty()
  SMTP_HOST: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  SMTP_PORT: number;

  @IsString()
  @IsNotEmpty()
  SMTP_USER: string;

  @IsString()
  @IsNotEmpty()
  SMTP_PASSWORD: string;

  @IsEmail()
  EMAIL_FROM: string;

  @IsString()
  @IsNotEmpty()
  EMAIL_FROM_NAME: string;

  @IsString()
  @IsNotEmpty()
  SENTRY_DSN: string;
}

/**
 * Validates the raw environment before the app starts. Errors name the
 * variable and the rule that failed, never the value (it may be a secret).
 */
export function validateEnvironment(
  raw: Record<string, unknown>,
): EnvironmentVariables {
  const config = plainToInstance(EnvironmentVariables, raw, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(config, {
    skipMissingProperties: false,
    whitelist: true,
  });
  if (errors.length > 0) {
    const lines = errors.map(
      (error) =>
        `${error.property}: ${Object.keys(error.constraints ?? {}).join(', ')}`,
    );
    throw new Error(
      `Invalid environment variables:\n${lines.join('\n')}`,
    );
  }
  return config;
}
