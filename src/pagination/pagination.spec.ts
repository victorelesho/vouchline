import { describe, expect, it } from 'vitest';
import { readCursorLimit } from './cursor.js';
import { MAX_PAGE_LIMIT } from './pagination.constants.js';
import { readSkipLimit } from './skip-limit.js';
import { escapeRegExp, readSort, searchFilter } from './search-sort.js';

describe('readSkipLimit (backend.md 6.6)', () => {
  it('uses the defaults when nothing is asked for', () => {
    expect(readSkipLimit({})).toEqual({ skip: 0, limit: 20 });
  });

  it('turns the text of a query string into numbers', () => {
    expect(readSkipLimit({ skip: '40', limit: '10' })).toEqual({ skip: 40, limit: 10 });
    expect(readSkipLimit({ limit: String(MAX_PAGE_LIMIT) }).limit).toBe(MAX_PAGE_LIMIT);
  });

  it('refuses a limit outside 1 to the maximum, and a skip that is not a whole number of 0 or more', () => {
    for (const query of [
      { limit: '0' },
      { limit: String(MAX_PAGE_LIMIT + 1) },
      { limit: '1e3' },
      { skip: '-1' },
      { skip: '9007199254740993' },
      { skip: '1.5' },
    ]) {
      expect(() => readSkipLimit(query), JSON.stringify(query)).toThrow();
    }
  });
});

describe('readCursorLimit', () => {
  it('uses the given default and no cursor when nothing is asked for', () => {
    expect(readCursorLimit({}, 50)).toEqual({ limit: 50 });
  });

  it('reads a cursor as an id, and refuses a limit outside the range', () => {
    const cursor = '6b2e3e816c86c887ea59760b';
    expect(readCursorLimit({ limit: '5', cursor }).cursor?.toHexString()).toBe(cursor);
    expect(() => readCursorLimit({ limit: '0' })).toThrow();
    expect(() => readCursorLimit({ limit: String(MAX_PAGE_LIMIT + 1) })).toThrow();
  });
});

describe('search and sort (lists)', () => {
  it('matches typed text literally, never as a pattern', () => {
    expect(escapeRegExp('a.b*c(d)')).toBe('a\\.b\\*c\\(d\\)');
    expect(searchFilter(['name'], '.*')).toEqual({ $and: [{ $or: [{ name: { $regex: '\\.\\*', $options: 'i' } }] }] });
  });

  it('needs every typed word to match at least one of the fields, and ignores a blank search', () => {
    const filter = searchFilter(['firstName', 'email'], ' ada  lovelace ') as { $and: unknown[] };
    expect(filter.$and).toHaveLength(2);
    expect(searchFilter(['name'], '   ')).toEqual({});
    expect(searchFilter(['name'], undefined)).toEqual({});
  });

  it('sorts only by the columns a list allows, and refuses anything else', () => {
    const allowed = { name: 'lastName' };
    expect(readSort({}, allowed, { createdAt: 1 })).toEqual({ createdAt: 1 });
    expect(readSort({ sortBy: 'name' }, allowed, {})).toEqual({ lastName: 1 });
    expect(readSort({ sortBy: 'name', sortDirection: 'desc' }, allowed, {})).toEqual({ lastName: -1 });
    expect(() => readSort({ sortBy: 'passwordHash' }, allowed, {})).toThrow();
    expect(() => readSort({ sortBy: 'constructor' }, allowed, {})).toThrow();
  });
});
