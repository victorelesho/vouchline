import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../../password/password-hasher.js';

const MAX_EMAIL_LENGTH = 254;
const MAX_CODE_INPUT_LENGTH = 64;

/** R43, R52: the emailed code and the password the person chooses. */
export class AcceptInvitationDto {
  @IsEmail()
  @MaxLength(MAX_EMAIL_LENGTH)
  email: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_CODE_INPUT_LENGTH)
  code: string;

  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH)
  @MaxLength(MAX_PASSWORD_LENGTH)
  password: string;
}

/** R44: asking for a reset code. */
export class ForgotPasswordDto {
  @IsEmail()
  @MaxLength(MAX_EMAIL_LENGTH)
  email: string;
}

/** R44, R45: the emailed code and the new password. */
export class ResetPasswordDto {
  @IsEmail()
  @MaxLength(MAX_EMAIL_LENGTH)
  email: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_CODE_INPUT_LENGTH)
  code: string;

  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH)
  @MaxLength(MAX_PASSWORD_LENGTH)
  password: string;
}

/** R46: the current password and the new one. */
export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_PASSWORD_LENGTH)
  currentPassword: string;

  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH)
  @MaxLength(MAX_PASSWORD_LENGTH)
  newPassword: string;
}
