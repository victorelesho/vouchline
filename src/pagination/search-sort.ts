import { BadRequestException } from '@nestjs/common';
import type { QueryFilter, SortOrder } from 'mongoose';
import type { SearchSortQueryDto } from './page-query.dto.js';

/** Escapes everything a regular expression treats as special, so typed text is only ever matched literally. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Turns the typed search text into a filter: every word must appear (in any
 * order, any case) in at least one of the given fields. The text is matched
 * literally, never as a pattern, so it cannot reach the query as an operator.
 * Returns an empty filter when nothing was typed.
 */
export function searchFilter<TDoc>(fields: string[], search: string | undefined): QueryFilter<TDoc> {
  const words = (search ?? '').split(/\s+/).filter(Boolean).slice(0, 6);
  if (words.length === 0) return {};
  return {
    $and: words.map((word) => ({
      $or: fields.map((field) => ({ [field]: { $regex: escapeRegExp(word), $options: 'i' } })),
    })),
  } as QueryFilter<TDoc>;
}

/**
 * The sort a list asked for, limited to the columns that list allows (`allowed`
 * maps the name the client sends to the stored field). Anything else is
 * refused, never passed to the database. `paginateBySkip` adds `_id` last.
 */
export function readSort(
  query: SearchSortQueryDto,
  allowed: Record<string, string>,
  fallback: Record<string, SortOrder>,
): Record<string, SortOrder> {
  if (query.sortBy === undefined) return fallback;
  const field = Object.hasOwn(allowed, query.sortBy) ? allowed[query.sortBy] : undefined;
  if (!field) {
    throw new BadRequestException({
      statusCode: 400,
      code: 'INVALID_SORT',
      message: `sortBy must be one of: ${Object.keys(allowed).join(', ')}.`,
    });
  }
  return { [field]: query.sortDirection === 'desc' ? -1 : 1 };
}
