import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const CLIENT_PLATFORMS = ['web', 'ios', 'android'] as const;

/** What a client's error boundary sends (CLAUDE.md sec. 5.10). Nothing else is accepted. */
export class ClientReportDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  message: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  stack?: string;

  /** The screen path. Query and fragment are removed again on the server. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  route: string;

  @IsIn(CLIENT_PLATFORMS)
  platform: (typeof CLIENT_PLATFORMS)[number];

  @IsString()
  @Matches(/^[\w.+-]{1,50}$/)
  appVersion: string;
}
