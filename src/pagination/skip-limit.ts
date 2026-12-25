import { BadRequestException } from '@nestjs/common';
import type { Model, QueryFilter, SortOrder } from 'mongoose';
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from './pagination.constants.js';
import type { SkipLimitQueryDto } from './page-query.dto.js';

export interface SkipLimitPage<T> {
  items: T[];
  /** How many records match in all, so screens can show page numbers. */
  total: number;
  skip: number;
  limit: number;
}

/** Turns the text values of a query string into numbers, within the allowed range. */
export function readSkipLimit(query: SkipLimitQueryDto): { skip: number; limit: number } {
  const skip = query.skip === undefined ? 0 : Number(query.skip);
  const limit = query.limit === undefined ? DEFAULT_PAGE_LIMIT : Number(query.limit);
  if (!Number.isSafeInteger(skip) || skip < 0) throw badPaging('skip must be 0 or more.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
    throw badPaging(`limit must be between 1 and ${MAX_PAGE_LIMIT}.`);
  }
  return { skip, limit };
}

/**
 * One page by skip and limit, with the total (for dashboards and admin tables).
 * `_id` is always the last sort key, so records with equal values keep one
 * stable order and never repeat or vanish between pages.
 */
export async function paginateBySkip<TDoc, TItem = TDoc>(
  model: Model<TDoc>,
  options: {
    filter: QueryFilter<TDoc>;
    sort: Record<string, SortOrder>;
    skip: number;
    limit: number;
    collation?: { locale: string; strength: number };
  },
): Promise<SkipLimitPage<TItem>> {
  const sort = { ...options.sort, _id: 1 as const };
  const find = model.find(options.filter).sort(sort).skip(options.skip).limit(options.limit);
  const count = model.countDocuments(options.filter);
  if (options.collation) {
    find.collation(options.collation);
    count.collation(options.collation);
  }
  const [items, total] = await Promise.all([find.lean<TItem[]>(), count]);
  return { items, total, skip: options.skip, limit: options.limit };
}

function badPaging(message: string): BadRequestException {
  return new BadRequestException({ statusCode: 400, code: 'INVALID_PAGING', message });
}
