import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { AppEnvironment } from '../config/env.validation.js';
import { SeedModule } from './seed.module.js';
import { SeedService } from './seed.service.js';

/**
 * `npm run seed`: creates the two staff roles, the Vouchline organization and
 * the owner. Safe to run again. It runs against whatever database the
 * environment points at, so check APP_ENV before running it (CLAUDE.md sec. 3).
 * It refuses to run when APP_ENV is `test`.
 */
async function main() {
  const app = await NestFactory.createApplicationContext(SeedModule, {
    logger: ['error', 'warn'],
  });
  try {
    const config = app.get(ConfigService<EnvironmentVariables, true>);
    const environment = config.get('APP_ENV', { infer: true });
    if (environment === AppEnvironment.Test) {
      throw new Error('Refusing to seed with APP_ENV=test.');
    }
    const result = await app.get(SeedService).run();
    console.log(`Seeded (${environment}):`, JSON.stringify(result));
  } finally {
    await app.close();
  }
}

await main();
