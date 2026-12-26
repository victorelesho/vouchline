import { IsNumberString, IsOptional, Matches } from 'class-validator';
import { ALERT_CURSOR } from '../tasks.service.js';

/** The next page of open alerts: the cursor names the severity group and the last alert seen. */
export class TaskAlertsQueryDto {
  @IsOptional()
  @IsNumberString({ no_symbols: true })
  limit?: string;

  @IsOptional()
  @Matches(ALERT_CURSOR)
  cursor?: string;
}
