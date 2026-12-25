import { IsMongoId, IsNumberString, IsOptional } from 'class-validator';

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
