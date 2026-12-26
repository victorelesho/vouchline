/** R7: a report moves DRAFT, then VERIFIED, then PUBLISHED. It can be returned to DRAFT before it is published. */
export enum ReportStatus {
  Draft = 'DRAFT',
  Verified = 'VERIFIED',
  Published = 'PUBLISHED',
}

/** The statuses of a version that is still being worked on. */
export const OPEN_REPORT_STATUSES = [ReportStatus.Draft, ReportStatus.Verified];
