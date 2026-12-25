import { type INestApplication, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { configureSession } from './auth/session/configure-session.js';
import { AppLogger } from './logging/app-logger.service.js';
import { requestContextMiddleware } from './logging/request-context.middleware.js';
import { configureSecurity } from './security/configure-security.js';

/**
 * Everything that sets up the running app, shared by `main.ts` and the tests so
 * both behave the same: security headers, CORS and CSRF, sessions and request
 * validation. The order matters: refused requests must never reach Redis.
 */
export function configureApp(app: INestApplication): void {
  // First, so every request (even a refused one) has an id, and every log line carries it.
  app.use(requestContextMiddleware);
  const logger = app.get(AppLogger);
  app.useLogger(logger);
  app.use(helmet());
  configureSecurity(app);
  configureSession(app);
  // `whitelist: true` only; any other option needs approval (CLAUDE.md sec. 2).
  app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
}
