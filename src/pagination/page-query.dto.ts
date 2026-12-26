import { IsIn, IsMongoId, IsNumberString, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Query-string paging. The values arrive as text (the global pipe may not
 * convert types), so they are only checked here and turned into numbers by
 * `readSkipLimit` and `readCursorLimit`.
 */
export class SkipLimitQueryDto {
  @IsOptional()
  @IsNumberString({ no_symbols: true })
  skip?: string;

  @IsOptional()
  @IsNumberString({ no_symbols: true })
  limit?: string;
}

export class CursorQueryDto {
  @IsOptional()
  @IsNumberString({ no_symbols: true })
  limit?: string;

  /** The `nextCursor` of the previous page. */
  @IsOptional()
  @IsMongoId()
  cursor?: string;
}

/** Paging plus the typed search text and the column a list is sorted by. */
export class SearchSortQueryDto extends SkipLimitQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;

  /** Which column to sort by. Each list names the ones it allows. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sortBy?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';
}
