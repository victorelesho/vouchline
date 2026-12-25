import { BadRequestException } from '@nestjs/common';
import { Types, type Model, type QueryFilter } from 'mongoose';
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from './pagination.constants.js';
import type { CursorQueryDto } from './page-query.dto.js';

export interface CursorPage<T> {
  items: T[];
  /** Send this as `cursor` to get the next page; `null` on the last page. */
  nextCursor: string | null;
}

export function readCursorLimit(
  query: CursorQueryDto,
  defaultLimit = DEFAULT_PAGE_LIMIT,
): { limit: number; cursor?: Types.ObjectId } {
  const limit = query.limit === undefined ? defaultLimit : Number(query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
    throw new BadRequestException({
      statusCode: 400,
      code: 'INVALID_PAGING',
      message: `limit must be between 1 and ${MAX_PAGE_LIMIT}.`,
    });
  }
  return { limit, ...(query.cursor ? { cursor: new Types.ObjectId(query.cursor) } : {}) };
}

/**
 * Newest first, by `_id`, for lists that can grow large (backend.md 6.6). The
 * cursor is the `_id` of the last record, so new records arriving while
 * someone pages never cause repeats or gaps. `_id` is unique, so it is its
 * own tie-break.
 */
export async function paginateByCursor<TDoc, TItem extends { _id: Types.ObjectId } = TDoc & { _id: Types.ObjectId }>(
  model: Model<TDoc>,
  options: { filter: QueryFilter<TDoc>; limit: number; cursor?: Types.ObjectId },
): Promise<CursorPage<TItem>> {
  const filter = (
    options.cursor
      ? { $and: [options.filter, { _id: { $lt: options.cursor } }] }
      : options.filter
  ) as QueryFilter<TDoc>;
  // One extra record tells us whether another page exists.
  const found = await model
    .find(filter)
    .sort({ _id: -1 })
    .limit(options.limit + 1)
    .lean<TItem[]>();
  const items = found.slice(0, options.limit);
  const hasMore = found.length > options.limit;
  return { items, nextCursor: hasMore ? items[items.length - 1]._id.toHexString() : null };
}
