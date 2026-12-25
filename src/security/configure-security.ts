import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { REQUEST_ID_HEADER } from '../logging/logging.constants.js';
import { createCsrfProtection } from './csrf-protection.js';
import { ALLOWED_REQUEST_HEADERS } from './security.constants.js';
import { getWebOrigin } from './web-origin.js';

/**
 * CORS and CSRF for the web app. CORS answers only the web origin (never `*`,
 * since cookies are sent), and CSRF protection refuses any state-changing
 * request that did not come from it. Call before sessions are set up, so a
 * refused request never touches Redis.
 */
export function configureSecurity(app: INestApplication): void {
  const config = app.get(ConfigService<EnvironmentVariables, true>);
  const webOrigin = getWebOrigin(config);

  app.enableCors({
    // Answer only our own origin; any other origin gets no CORS headers at all.
    origin: (requestOrigin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) =>
      callback(null, requestOrigin === webOrigin),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ALLOWED_REQUEST_HEADERS,
    exposedHeaders: [REQUEST_ID_HEADER], // so the web app can show the id with an error
    maxAge: 600,
  });
  app.use(createCsrfProtection(webOrigin));
}
