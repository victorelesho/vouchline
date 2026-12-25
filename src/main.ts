import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import type { EnvironmentVariables } from './config/env.validation.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService<EnvironmentVariables, true>);

  configureApp(app);
  app.enableShutdownHooks(); // lets the error reporter send what is waiting before the process ends

  await app.listen(config.get('PORT', { infer: true }));
}

await bootstrap();
