/** Why a session was ended by the server (not by the user logging out). */
export enum SessionEndReason {
  SignedInElsewhere = 'SIGNED_IN_ELSEWHERE',
  PasswordChanged = 'PASSWORD_CHANGED',
  PasswordReset = 'PASSWORD_RESET',
  Deactivated = 'DEACTIVATED',
}
