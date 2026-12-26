import { IsEnum, IsMongoId, IsOptional } from 'class-validator';
import { ActivityAction } from '../../../entities/domains/activity/activity-action.enum.js';
import { CursorQueryDto } from '../../../pagination/page-query.dto.js';
import { IsCalendarDate } from '../../../validation/is-calendar-date.js';

/** R42: the history, filtered by person, action and date. */
export class ActivityQueryDto extends CursorQueryDto {
  /** A person: matches what they did and what was done to them. */
  @IsOptional()
  @IsMongoId()
  _userId?: string;

  /** A transaction: everything done to it or to its positions. */
  @IsOptional()
  @IsMongoId()
  _transactionId?: string;

  @IsOptional()
  @IsEnum(ActivityAction)
  action?: ActivityAction;

  /** From the start of this business day, inclusive. A calendar date: ISO 8601 at 00:00:00.000Z. */
  @IsOptional()
  @IsCalendarDate()
  fromDate?: string;

  /** Up to the end of this business day, inclusive. A calendar date: ISO 8601 at 00:00:00.000Z. */
  @IsOptional()
  @IsCalendarDate()
  toDate?: string;
}
