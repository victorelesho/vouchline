import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';

/**
 * The web app's origin (scheme, host and port, no path or trailing slash), as
 * browsers send it in the `Origin` header. A path or trailing slash in the
 * environment value is dropped, so a harmless typo cannot lock everyone out.
 */
export function getWebOrigin(
  config: ConfigService<EnvironmentVariables, true>,
): string {
  return new URL(config.get('WEB_ORIGIN', { infer: true })).origin;
}
