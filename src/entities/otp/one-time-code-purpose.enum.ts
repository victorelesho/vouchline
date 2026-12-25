/** What a one-time code lets its holder do. A code works for its own purpose only. */
export enum OneTimeCodePurpose {
  /** Set a first password and activate the account (R43, R52). */
  Invitation = 'INVITATION',
  /** Set a new password after forgetting it (R44, R45). */
  PasswordReset = 'PASSWORD_RESET',
}
