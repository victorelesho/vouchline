import { describe, expect, it } from 'vitest';
import { isCalendarDate } from './is-calendar-date.js';

describe('calendar dates travel as UTC midnight (sec. 5.8)', () => {
  it('accepts midnight UTC', () => {
    expect(isCalendarDate('2026-12-25T00:00:00.000Z')).toBe(true);
    expect(isCalendarDate('2026-12-25T00:00:00Z')).toBe(true);
  });

  it('refuses any other time, offsets, date-only and impossible days', () => {
    for (const value of ['2026-12-24T23:00:00.000Z', '2026-12-25T00:00:00.001Z', '2026-12-25', '2026-02-31T00:00:00.000Z', '2026-12-25T00:00:00+01:00', 5]) {
      expect(isCalendarDate(value), String(value)).toBe(false);
    }
  });
});
