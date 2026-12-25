import { describe, expect, it } from 'vitest';
import { isUtcInstant } from './is-utc-instant.js';

describe('isUtcInstant (backend.md 6.10, CLAUDE.md sec. 5.8)', () => {
  it('accepts an ISO 8601 date and time ending in Z, with or without milliseconds', () => {
    for (const value of [
      '2026-12-25T09:30:00Z',
      '2026-12-25T09:30:00.000Z',
      '2026-12-25T09:30:00.5Z',
      '2024-02-29T23:59:59.999Z',
    ]) {
      expect(isUtcInstant(value), value).toBe(true);
    }
  });

  it('refuses offsets, a missing Z, date-only values and other formats', () => {
    for (const value of [
      '2026-12-25T09:30:00+01:00',
      '2026-12-25T09:30:00+00:00',
      '2026-12-25T09:30:00',
      '2026-12-25',
      '2026-12-25 09:30:00Z',
      '25/12/2026',
      'Fri, 25 Dec 2026 09:30:00 GMT',
      '1798191000000',
      'yesterday',
      '',
    ]) {
      expect(isUtcInstant(value), value).toBe(false);
    }
  });

  it('refuses dates that do not exist, instead of rolling them into another day', () => {
    for (const value of [
      '2026-02-31T00:00:00Z',
      '2026-13-01T00:00:00Z',
      '2025-02-29T00:00:00Z',
      '2026-12-25T24:00:00Z',
      '2026-12-25T09:60:00Z',
    ]) {
      expect(isUtcInstant(value), value).toBe(false);
    }
  });

  it('refuses anything that is not text', () => {
    for (const value of [undefined, null, 1798191000000, {}, ['2026-12-25T09:30:00Z'], new Date(0)]) {
      expect(isUtcInstant(value)).toBe(false);
    }
  });
});
