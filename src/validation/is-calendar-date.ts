import { registerDecorator, type ValidationOptions } from 'class-validator';
import { isUtcInstant } from './is-utc-instant.js';

/**
 * True for a calendar date as it travels: an ISO 8601 instant at exactly
 * 00:00:00.000Z (CLAUDE.md sec. 5.8). Any other time of day is refused, so a
 * client cannot send a local midnight by mistake.
 */
export function isCalendarDate(value: unknown): value is string {
  return isUtcInstant(value) && new Date(value).getTime() % 86_400_000 === 0;
}

export function IsCalendarDate(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'isCalendarDate',
      target: target.constructor,
      propertyName: propertyKey as string,
      options: {
        message: `${String(propertyKey)} must be a calendar date at midnight UTC, for example 2026-12-25T00:00:00.000Z.`,
        ...options,
      },
      validator: { validate: (value: unknown) => isCalendarDate(value) },
    });
}
