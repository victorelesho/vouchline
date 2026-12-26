import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { AppEnvironment } from '../config/env.validation.js';
import { SampleModule } from './sample.module.js';
import { SampleService } from './sample.service.js';

/**
 * `npm run seed:sample [-- --without-alpha-repayment]`: the README sample data (sec. 6). It writes to whatever
 * database the environment points at, so it runs only when APP_ENV is `development` (CLAUDE.md sec. 3).
 * The flag leaves out Alpha's first repayment, for the walkthrough that records it by hand.
 */
async function main() {
  const app = await NestFactory.createApplicationContext(SampleModule, { logger: ['error', 'warn'] });
  try {
    const environment = app.get(ConfigService<EnvironmentVariables, true>).get('APP_ENV', { infer: true });
    if (environment !== AppEnvironment.Development) {
      throw new Error(`Refusing to load sample data with APP_ENV=${environment}. It runs only in development.`);
    }
    const result = await app.get(SampleService).run({ withoutAlphaRepayment: process.argv.includes('--without-alpha-repayment') });
    console.log(`Sample data (${environment}):`, JSON.stringify(result));
  } finally {
    await app.close();
  }
}

await main();
