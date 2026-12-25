import { registerDecorator, type ValidationOptions } from 'class-validator';

const UTC_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

/**
 * True for an ISO 8601 date and time that ends in `Z`: the only form clients
 * may send for an instant (CLAUDE.md sec. 5.8, backend.md 6.10). Offsets such
 * as `+01:00`, date-only values and impossible dates are all refused.
 */
export function isUtcInstant(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = UTC_INSTANT.exec(value);
  if (!match) return false;
  const [, year, month, day, hour, minute, second, fraction = '0'] = match;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return false;
  // A date that "rolls over" (31 February) comes back as a different day.
  return (
    parsed.getUTCFullYear() === Number(year) &&
    parsed.getUTCMonth() + 1 === Number(month) &&
    parsed.getUTCDate() === Number(day) &&
    parsed.getUTCHours() === Number(hour) &&
    parsed.getUTCMinutes() === Number(minute) &&
    parsed.getUTCSeconds() === Number(second) &&
    parsed.getUTCMilliseconds() === Number(fraction.padEnd(3, '0'))
  );
}

export function IsUtcInstant(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'isUtcInstant',
      target: target.constructor,
      propertyName: propertyKey as string,
      options: {
        message: `${String(propertyKey)} must be an ISO 8601 date and time ending in Z, for example 2026-12-25T09:30:00.000Z.`,
        ...options,
      },
      validator: { validate: (value: unknown) => isUtcInstant(value) },
    });
}
