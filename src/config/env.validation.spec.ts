import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env.validation.js';

const validEnvironment = {
  APP_ENV: 'test',
  PORT: '3000',
  MONGODB_URI: 'mongodb://localhost:27017/test',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'a'.repeat(32),
  SESSION_TTL_SECONDS: '28800',
  WEB_ORIGIN: 'http://localhost:5173',
  COOKIE_DOMAIN: 'localhost',
  OWNER_EMAIL: 'owner@example.test',
  OWNER_PASSWORD: 'twelve-chars!',
  OWNER_FIRST_NAME: 'Test',
  OWNER_LAST_NAME: 'Owner',
  OWNER_PHONE_NUMBER: '0000000000',
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'user',
  SMTP_PASSWORD: 'password',
  EMAIL_FROM: 'noreply@example.test',
  EMAIL_FROM_NAME: 'Vouchline',
  SENTRY_DSN: 'https://key@example.test/1',
};

describe('environment validation (CLAUDE.md sec. 5.5)', () => {
  it('accepts a complete environment and converts numbers', () => {
    const config = validateEnvironment(validEnvironment);
    expect(config.PORT).toBe(3000);
    expect(config.SESSION_TTL_SECONDS).toBe(28800);
  });

  it('refuses to start when any variable is missing', () => {
    for (const name of Object.keys(validEnvironment)) {
      const incomplete: Record<string, unknown> = { ...validEnvironment };
      delete incomplete[name];
      expect(() => validateEnvironment(incomplete), name).toThrow(name);
    }
  });

  it('R49: refuses a seeded owner password shorter than 12 characters', () => {
    expect(() =>
      validateEnvironment({ ...validEnvironment, OWNER_PASSWORD: 'short-11-ch' }),
    ).toThrow('OWNER_PASSWORD');
  });

  it('never prints a variable value in its error', () => {
    const secretValue = 'leaky-7';
    let message = '';
    try {
      validateEnvironment({ ...validEnvironment, OWNER_PASSWORD: secretValue });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('OWNER_PASSWORD');
    expect(message).not.toContain(secretValue);
  });
});
