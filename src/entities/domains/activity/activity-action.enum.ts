/** What an activity record says happened (R42). New actions are added as their flows are built. */
export enum ActivityAction {
  SignIn = 'SIGN_IN',
  InvitationAccepted = 'INVITATION_ACCEPTED',
  PasswordChanged = 'PASSWORD_CHANGED',
  PasswordReset = 'PASSWORD_RESET',
  OrganizationCreated = 'ORGANIZATION_CREATED',
  UserInvited = 'USER_INVITED',
  InvitationResent = 'INVITATION_RESENT',
  /** The never-accepted invitation was removed (R52). */
  InvitationCancelled = 'INVITATION_CANCELLED',
  RoleChanged = 'ROLE_CHANGED',
  UserDeactivated = 'USER_DEACTIVATED',
  UserReactivated = 'USER_REACTIVATED',
}
