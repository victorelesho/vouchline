import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone.js';
import utc from 'dayjs/plugin/utc.js';
import { BUSINESS_TIMEZONE } from './business-timezone.js';

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * The UTC instant at which the business day containing `instant` begins.
 * Business-day boundaries are computed in the business timezone and returned
 * as UTC (backend.md 6.10). The zone is optional and defaults to the constant.
 */
export function startOfBusinessDay(
  instant: Date,
  zone: string = BUSINESS_TIMEZONE,
): Date {
  return dayjs(instant).tz(zone).startOf('day').toDate();
}

/** The UTC instant at which the next business day begins. */
export function startOfNextBusinessDay(
  instant: Date,
  zone: string = BUSINESS_TIMEZONE,
): Date {
  return dayjs(instant).tz(zone).startOf('day').add(1, 'day').toDate();
}

/**
 * The UTC window of one business day, picked by a calendar date (a `Date` at
 * 00:00:00.000Z, CLAUDE.md sec. 5.8). `start` is inclusive, `end` is the start
 * of the next business day and exclusive. Daylight-saving days come out 23 or
 * 25 hours long in zones that have it.
 */
export function businessDayWindow(
  calendarDate: Date,
  zone: string = BUSINESS_TIMEZONE,
): { start: Date; end: Date } {
  const day = dayjs.tz(calendarDate.toISOString().slice(0, 10), zone).startOf('day');
  return { start: day.toDate(), end: day.add(1, 'day').startOf('day').toDate() };
}
