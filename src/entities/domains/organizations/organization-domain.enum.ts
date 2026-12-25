/**
 * The app's administrative domains (README sec. 7, backend.md 6.14). Every
 * organization has exactly one, set at creation, and it never changes. It also
 * decides which portal the organization's users see.
 */
export enum OrganizationDomain {
  Internal = 'INTERNAL',
  Investor = 'INVESTOR',
  Investee = 'INVESTEE',
}
