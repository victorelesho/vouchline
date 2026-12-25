import type { ConfigService } from '@nestjs/config';
import {
  AppEnvironment,
  type EnvironmentVariables,
} from '../../config/env.validation.js';

/**
 * A cookie Domain of `localhost` is not reliable in browsers; for it, the
 * correct cookie is host-only, which means leaving the Domain attribute out.
 */
function cookieDomain(value: string): string | undefined {
  return value === 'localhost' ? undefined : value;
}

/**
 * The attributes of the session cookie (CLAUDE.md sec. 6.3): httpOnly, secure
 * in production, sameSite lax. The same options are needed to clear it.
 */
export function sessionCookieOptions(
  config: ConfigService<EnvironmentVariables, true>,
) {
  const isProduction =
    config.get('APP_ENV', { infer: true }) === AppEnvironment.Production;
  const domain = cookieDomain(config.get('COOKIE_DOMAIN', { infer: true }));
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax' as const,
    path: '/',
    ...(domain ? { domain } : {}),
  };
}
