import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;
/** Digits with an optional leading +, spaces, hyphens and brackets. The number is only stored; nothing is sent to it. */
const PHONE_PATTERN = /^\+?[0-9 ()-]{7,20}$/;
/** At least one visible character, so a name of spaces cannot get past the checks. */
const HAS_VISIBLE_CHARACTER = /\S/;

/** R50: what the owner enters for a person being invited. */
export class InviteeProfileDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'firstName must not be empty.' })
  firstName: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_NAME_LENGTH)
  middleName?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME_LENGTH)
  @Matches(HAS_VISIBLE_CHARACTER, { message: 'lastName must not be empty.' })
  lastName: string;

  @IsEmail()
  @MaxLength(MAX_EMAIL_LENGTH)
  email: string;

  @IsString()
  @Matches(PHONE_PATTERN, { message: 'phoneNumber must be 7 to 20 digits, optionally starting with +.' })
  phoneNumber: string;
}
