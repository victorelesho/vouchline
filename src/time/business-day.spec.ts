import { describe, expect, it } from 'vitest';
import { BUSINESS_TIMEZONE } from './business-timezone.js';
import { businessCalendarDate, businessDayWindow, startOfBusinessDay, startOfNextBusinessDay } from './business-day.js';

describe('business-day boundaries (backend.md 6.10)', () => {
  it('the business timezone is Africa/Lagos', () => {
    expect(BUSINESS_TIMEZONE).toBe('Africa/Lagos');
  });

  it('a day starts at 23:00 UTC of the previous day (Lagos is UTC+1)', () => {
    const instant = new Date('2026-03-10T12:00:00.000Z');
    expect(startOfBusinessDay(instant).toISOString()).toBe(
      '2026-03-09T23:00:00.000Z',
    );
  });

  it('an instant just before the Lagos midnight belongs to the earlier day', () => {
    const instant = new Date('2026-03-10T22:59:59.999Z');
    expect(startOfBusinessDay(instant).toISOString()).toBe(
      '2026-03-09T23:00:00.000Z',
    );
  });

  it('an instant at the Lagos midnight starts the next day', () => {
    const instant = new Date('2026-03-10T23:00:00.000Z');
    expect(startOfBusinessDay(instant).toISOString()).toBe(
      '2026-03-10T23:00:00.000Z',
    );
  });

  it('the next day starts 24 hours later', () => {
    const instant = new Date('2026-03-10T12:00:00.000Z');
    expect(startOfNextBusinessDay(instant).toISOString()).toBe(
      '2026-03-10T23:00:00.000Z',
    );
  });

  it('accepts an explicit zone, which overrides the default', () => {
    const instant = new Date('2026-03-10T12:00:00.000Z');
    expect(startOfBusinessDay(instant, 'UTC').toISOString()).toBe(
      '2026-03-10T00:00:00.000Z',
    );
  });

  it('a calendar date picks the whole business day, from 23:00 UTC the evening before', () => {
    const window = businessDayWindow(new Date('2026-03-10T00:00:00.000Z'));
    expect(window.start.toISOString()).toBe('2026-03-09T23:00:00.000Z');
    expect(window.end.toISOString()).toBe('2026-03-10T23:00:00.000Z');
  });

  it('a calendar date in a zone with daylight saving gives a 23-hour day', () => {
    const window = businessDayWindow(new Date('2026-03-08T00:00:00.000Z'), 'America/New_York');
    expect(window.end.getTime() - window.start.getTime()).toBe(23 * 3_600_000);
  });
});

describe('businessCalendarDate: today as a calendar date in the business timezone', () => {
  it('gives the Lagos date at midnight UTC', () => {
    expect(businessCalendarDate(new Date('2026-03-10T12:00:00.000Z')).toISOString()).toBe('2026-03-10T00:00:00.000Z');
  });

  it('is already the next day from 23:00 UTC, when Lagos has passed midnight', () => {
    expect(businessCalendarDate(new Date('2026-03-10T22:59:59.999Z')).toISOString()).toBe('2026-03-10T00:00:00.000Z');
    expect(businessCalendarDate(new Date('2026-03-10T23:00:00.000Z')).toISOString()).toBe('2026-03-11T00:00:00.000Z');
  });

  it('accepts an explicit zone', () => {
    expect(businessCalendarDate(new Date('2026-03-10T23:00:00.000Z'), 'UTC').toISOString()).toBe('2026-03-10T00:00:00.000Z');
  });
});
