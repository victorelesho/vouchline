import { getModelToken } from '@nestjs/mongoose';
import sharp from 'sharp';
import { Types, type Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { ActivityAction } from '../src/entities/domains/activity/activity-action.enum.js';
import { ActivityRecord, type ActivityRecordDocument } from '../src/entities/domains/activity/activity-record.schema.js';
import { Agreement } from '../src/entities/domains/agreements/agreement.schema.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import { Organization, type OrganizationDocument } from '../src/entities/domains/organizations/organization.schema.js';
import { EvidenceFile } from '../src/entities/domains/reports/evidence-file.schema.js';
import { MonitoringReport } from '../src/entities/domains/reports/monitoring-report.schema.js';
import { RepaymentEntry } from '../src/entities/domains/repayments/repayment-entry.schema.js';
import { RoleCode } from '../src/entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../src/entities/domains/roles/role.schema.js';
import { SEEDED_ROLES } from '../src/entities/domains/roles/seeded-roles.js';
import { Instalment } from '../src/entities/domains/schedules/instalment.schema.js';
import { Milestone } from '../src/entities/domains/schedules/milestone.schema.js';
import { MonitoringDate } from '../src/entities/domains/schedules/monitoring-date.schema.js';
import { Position } from '../src/entities/domains/transactions/position.schema.js';
import { Transaction } from '../src/entities/domains/transactions/transaction.schema.js';
import { UserStatus } from '../src/entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../src/entities/domains/users/user.schema.js';
import { createTestApp, type TestApp } from './helpers/create-test-app.js';

const PASSWORD = 'the-first-password-123';
const NOT_FOUND = { statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Not found.' };
const START = '2020-01-01T00:00:00.000Z';
const VISIT = '2020-03-01T00:00:00.000Z';
const LATER_VISIT = '2020-04-01T00:00:00.000Z';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

describe('monitoring reports, evidence, verification and publication (R5 to R14, R32, R33, R37)', () => {
  let t: TestApp;
  let passwordHash: string;
  let organizations: Model<OrganizationDocument>;
  let users: Model<UserDocument>;
  let roles: Model<RoleDocument>;
  let activity: Model<ActivityRecordDocument>;
  let others: Model<unknown>[];
  let vouchline: OrganizationDocument;
  let investorA: OrganizationDocument;
  let investorB: OrganizationDocument;
  let investorC: OrganizationDocument;
  let alpha: OrganizationDocument;
  let horizon: OrganizationDocument;

  const EMAIL = {
    owner: 'owner@vouchline.test',
    officer: 'officer@vouchline.test',
    officer2: 'officer2@vouchline.test',
    reviewer: 'reviewer@vouchline.test',
    reviewer2: 'reviewer2@vouchline.test',
    investorA: 'a@investor.test',
    investorB: 'b@investor.test',
    investorC: 'c@investor.test',
    alpha: 'alpha@investee.test',
    horizon: 'horizon@investee.test',
  } as const;

  const signedIn = async (email: string) => {
    const browser = t.webAgent();
    await browser.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return browser;
  };
  type Browser = Awaited<ReturnType<typeof signedIn>>;
  const idOf = (organization: OrganizationDocument) => organization._id.toHexString();

  /** Investor A (N100m) and investor B (N60m) in Alpha's sesame transaction, with a procurement and a sale milestone and a visit date. */
  async function setUp() {
    const officer = await signedIn(EMAIL.officer);
    const created = await officer
      .post('/transactions')
      .send({
        _investeeOrganizationId: idOf(alpha),
        activity: 'Sesame procurement and sale',
        commodity: 'SESAME',
        startDate: START,
        expectedVolumeInput: '100',
        expectedVolumeUnit: 'TONNE',
        procurementPriceInput: '1000000',
        projectedSellingPriceInput: '1250000',
      })
      .expect(201);
    const transactionId = created.body._id as string;
    const positionA = (await officer.post(`/transactions/${transactionId}/positions`).send({ _investorOrganizationId: idOf(investorA), capitalInput: '100000000' }).expect(201)).body as { _id: string };
    await officer.post(`/transactions/${transactionId}/positions`).send({ _investorOrganizationId: idOf(investorB), capitalInput: '60000000' }).expect(201);
    const procurement = (await officer.post(`/transactions/${transactionId}/milestones`).send({ name: 'Procurement complete', kind: 'PROCUREMENT', dueDate: '2020-02-01T00:00:00.000Z' }).expect(201)).body as { _id: string };
    await officer.post(`/transactions/${transactionId}/milestones`).send({ name: 'Sale complete', kind: 'SALE', dueDate: '2020-09-01T00:00:00.000Z' }).expect(201);
    const visitDate = (await officer.post(`/transactions/${transactionId}/monitoring-dates`).send({ scheduledDate: VISIT }).expect(201)).body as { _id: string };
    const owner = await signedIn(EMAIL.owner);
    for (const [investor, reference] of [[investorA, 'AGR-A'], [investorB, 'AGR-B']] as const) {
      await owner.post(`/transactions/${transactionId}/agreements`).send({ _investorOrganizationId: idOf(investor), reference, startDate: START }).expect(201);
    }
    return { officer, owner, reviewer: await signedIn(EMAIL.reviewer), transactionId, positionA, procurementId: procurement._id, visitDateId: visitDate._id };
  }

  const reportsUrl = (transactionId: string) => `/transactions/${transactionId}/reports`;

  const upload = (browser: Browser, transactionId: string, versionId: string, file: Buffer, filename = 'receipt.pdf', contentType = 'application/pdf') =>
    browser.post(`${reportsUrl(transactionId)}/${versionId}/evidence`).attach('file', file, { filename, contentType });

  /** The sample Alpha report: 80 t observed with a receipt, 20 t stated. */
  async function alphaDraft(officer: Browser, transactionId: string, procurementId: string, extra: Record<string, unknown> = {}) {
    const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
    const versionId = first.body._id as string;
    const evidence = (await upload(officer, transactionId, versionId, PDF).expect(201)).body as { _id: string };
    const saved = await officer
      .patch(`${reportsUrl(transactionId)}/${versionId}`)
      .send({
        version: first.body.version,
        summary: 'Warehouse visit.',
        findings: [
          { statement: '80 t of sesame counted in the warehouse.', basis: 'OBSERVED', volumeInput: '80', volumeUnit: 'TONNE', procurementComplete: false, milestoneIds: [procurementId], evidenceIds: [evidence._id] },
          { statement: 'Supplier will deliver the remaining 20 t.', basis: 'STATED', volumeInput: '20', volumeUnit: 'TONNE' },
        ],
        ...extra,
      })
      .expect(200);
    return { versionId, evidenceId: evidence._id, version: saved.body.version as number, body: saved.body };
  }

  async function publishAlpha(officer: Browser, reviewer: Browser, transactionId: string, procurementId: string) {
    const draft = await alphaDraft(officer, transactionId, procurementId);
    const verified = await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version }).expect(200);
    const published = await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/publish`).send({ version: verified.body.version }).expect(200);
    return { ...draft, publishedVersion: published.body.version as number };
  }

  beforeAll(async () => {
    t = await createTestApp();
    const get = <T>(token: unknown) => t.moduleRef.get<T>(token as never, { strict: false });
    organizations = get(getModelToken(Organization.name));
    users = get(getModelToken(User.name));
    roles = get(getModelToken(Role.name));
    activity = get(getModelToken(ActivityRecord.name));
    others = [Transaction, Position, Agreement, Milestone, MonitoringDate, Instalment, RepaymentEntry, MonitoringReport, EvidenceFile].map((model) => get<Model<unknown>>(getModelToken(model.name)));
    passwordHash = await get<PasswordHasher>(PasswordHasher).hash(PASSWORD);
    await Promise.all([organizations, users, roles, activity, ...others].map((model) => (model as Model<unknown>).init()));
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.deleteOwnKeys();
    t.storage.files.clear();
    await activity.collection.deleteMany({}); // the history refuses deletes through Mongoose, by design
    await Promise.all([organizations, users, roles, ...others].map((model) => (model as Model<unknown>).deleteMany({})));
    await roles.create(SEEDED_ROLES.map((role) => ({ ...role })));
    const officerRole = (await roles.findOne({ code: RoleCode.MonitoringOfficer }))!;
    const reviewerRole = (await roles.findOne({ code: RoleCode.Reviewer }))!;
    vouchline = await organizations.create({ name: 'Vouchline', domain: OrganizationDomain.Internal });
    investorA = await organizations.create({ name: 'Investor A', domain: OrganizationDomain.Investor });
    investorB = await organizations.create({ name: 'Investor B', domain: OrganizationDomain.Investor });
    investorC = await organizations.create({ name: 'Investor C', domain: OrganizationDomain.Investor });
    alpha = await organizations.create({ name: 'Alpha Commodities', domain: OrganizationDomain.Investee });
    horizon = await organizations.create({ name: 'Horizon Trading', domain: OrganizationDomain.Investee });
    const person = { lastName: 'Person', phoneNumber: '0000000000', passwordHash, status: UserStatus.Active };
    await users.create([
      { ...person, firstName: 'Olu', email: EMAIL.owner, _organizationId: vouchline._id, isOwner: true },
      { ...person, firstName: 'Tunde', email: EMAIL.officer, _organizationId: vouchline._id, _roleId: officerRole._id },
      { ...person, firstName: 'Bola', email: EMAIL.officer2, _organizationId: vouchline._id, _roleId: officerRole._id },
      { ...person, firstName: 'Ngozi', email: EMAIL.reviewer, _organizationId: vouchline._id, _roleId: reviewerRole._id },
      { ...person, firstName: 'Kemi', email: EMAIL.reviewer2, _organizationId: vouchline._id, _roleId: reviewerRole._id },
      { ...person, firstName: 'Amaka', email: EMAIL.investorA, _organizationId: investorA._id, isOwner: true },
      { ...person, firstName: 'Femi', email: EMAIL.investorB, _organizationId: investorB._id, isOwner: true },
      { ...person, firstName: 'Chika', email: EMAIL.investorC, _organizationId: investorC._id, isOwner: true },
      { ...person, firstName: 'Musa', email: EMAIL.alpha, _organizationId: alpha._id, isOwner: true },
      { ...person, firstName: 'Chidinma', email: EMAIL.horizon, _organizationId: horizon._id, isOwner: true },
    ]);
  });

  describe('the walkthrough: record, verify, publish', () => {
    it('R12: a draft is invisible to investors and investees; once published both see it with its evidence, and the figures move', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const draft = await alphaDraft(officer, transactionId, procurementId);
      const investor = await signedIn(EMAIL.investorA);
      const investee = await signedIn(EMAIL.alpha);
      for (const browser of [investor, investee]) {
        const base = browser === investor ? '/portfolio' : '/my';
        expect((await browser.get(`${base}/transactions/${transactionId}/reports`).expect(200)).body).toEqual([]);
        expect((await browser.get(`${base}/transactions/${transactionId}/reports/evidence/${draft.evidenceId}/file`)).body).toEqual(NOT_FOUND);
        const view = (await browser.get(`${base}/transactions/${transactionId}`).expect(200)).body;
        expect(view.verification.verifiedVolume).toBeNull();
        expect(view.milestones[0].met).toBe(false);
      }

      const verified = await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version }).expect(200);
      expect(verified.body.status).toBe('VERIFIED');
      expect((await investor.get(`/portfolio/transactions/${transactionId}/reports`).expect(200)).body).toEqual([]);
      await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/publish`).send({ version: verified.body.version }).expect(200);

      for (const [browser, base] of [[investor, '/portfolio'], [investee, '/my']] as const) {
        const reports = (await browser.get(`${base}/transactions/${transactionId}/reports`).expect(200)).body;
        expect(reports).toHaveLength(1);
        expect(reports[0]).toMatchObject({ status: 'PUBLISHED', versionNumber: 1, current: true, returns: [] });
        expect(reports[0].evidence).toHaveLength(1);
        const file = await browser.get(`${base}/transactions/${transactionId}/reports/evidence/${draft.evidenceId}/file`).expect(200);
        expect(file.headers['content-type']).toContain('application/pdf');
        expect(file.headers['cache-control']).toContain('no-store');
        expect(Buffer.from(file.body)).toEqual(PDF);
        const view = (await browser.get(`${base}/transactions/${transactionId}`).expect(200)).body;
        expect(view.verification).toMatchObject({ verifiedVolume: { quantity: 80_000 }, verifiedBasisPoints: 8000, shortfallBasisPoints: 2000, procurementComplete: false, publishedReportCount: 1 });
        expect(view.milestones.find((milestone: { kind: string }) => milestone.kind === 'PROCUREMENT')).toMatchObject({ met: true, overdue: false });
      }
    });

    it('R10: the stated 20 t is shown as unconfirmed and never added to the verified volume', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      await publishAlpha(officer, reviewer, transactionId, procurementId);
      const investor = await signedIn(EMAIL.investorA);
      const [report] = (await investor.get(`/portfolio/transactions/${transactionId}/reports`).expect(200)).body;
      const stated = report.findings.find((finding: { basis: string }) => finding.basis === 'STATED');
      expect(stated).toMatchObject({ confirmed: false, volume: { quantity: 20_000 } });
      const view = (await investor.get(`/portfolio/transactions/${transactionId}`).expect(200)).body;
      expect(view.verification.verifiedVolume.quantity).toBe(80_000);
    });

    it('R14: creation, verification and publication each record who and when, and the history keeps them', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      await publishAlpha(officer, reviewer, transactionId, procurementId);
      const [report] = (await officer.get(reportsUrl(transactionId)).expect(200)).body;
      expect(report.recordedBy).toMatchObject({ firstName: 'Tunde' });
      expect(report.verifiedBy).toMatchObject({ firstName: 'Ngozi' });
      expect(report.publishedBy).toMatchObject({ firstName: 'Ngozi' });
      for (const stamp of [report.recordedBy, report.verifiedBy, report.publishedBy]) expect(new Date(stamp.occurredDateTime).getTime()).toBeGreaterThan(0);
      const actions = (await activity.find({ _targetTransactionId: new Types.ObjectId(transactionId) }).lean()).map((record) => record.action);
      for (const action of [ActivityAction.ReportCreated, ActivityAction.ReportUpdated, ActivityAction.EvidenceUploaded, ActivityAction.ReportVerified, ActivityAction.ReportPublished]) {
        expect(actions, action).toContain(action);
      }
    });

    it('R37: procurement is complete only when a published, supported finding says so', async () => {
      const { officer, reviewer, transactionId } = await setUp();
      const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
      const evidence = (await upload(officer, transactionId, first.body._id, PDF).expect(201)).body;
      const saved = await officer
        .patch(`${reportsUrl(transactionId)}/${first.body._id}`)
        .send({ version: first.body.version, findings: [{ statement: 'All stock bought.', basis: 'OBSERVED', procurementComplete: true, evidenceIds: [evidence._id] }] })
        .expect(200);
      expect((await officer.get(`/transactions/${transactionId}`).expect(200)).body.verification.procurementComplete).toBe(false);
      const verified = await reviewer.post(`${reportsUrl(transactionId)}/${first.body._id}/verify`).send({ version: saved.body.version }).expect(200);
      await reviewer.post(`${reportsUrl(transactionId)}/${first.body._id}/publish`).send({ version: verified.body.version }).expect(200);
      expect((await officer.get(`/transactions/${transactionId}`).expect(200)).body.verification.procurementComplete).toBe(true);
    });

    it('a published report that answers a scheduled visit marks that visit done', async () => {
      const { officer, reviewer, transactionId, procurementId, visitDateId } = await setUp();
      const before = (await officer.get(`/transactions/${transactionId}`).expect(200)).body;
      expect(before.monitoringDates[0]).toMatchObject({ done: false, overdue: true });
      const draft = await alphaDraft(officer, transactionId, procurementId, { monitoringDateId: visitDateId });
      const verified = await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version }).expect(200);
      await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/publish`).send({ version: verified.body.version }).expect(200);
      expect((await officer.get(`/transactions/${transactionId}`).expect(200)).body.monitoringDates[0]).toMatchObject({ done: true, overdue: false });
    });
  });

  describe('R8: nobody verifies or publishes what they wrote or changed', () => {
    it('refuses the recorder, the owner who recorded it, and anyone who edited it', async () => {
      const { officer, owner, reviewer, transactionId, procurementId } = await setUp();
      // The owner holds every permission but is still held to R8 for a report they recorded.
      const ownerDraft = await owner.post(reportsUrl(transactionId)).send({ visitDate: VISIT, findings: [{ statement: 'Seen.', basis: 'OBSERVED' }] }).expect(201);
      const refused = await owner.post(`${reportsUrl(transactionId)}/${ownerDraft.body._id}/verify`).send({ version: ownerDraft.body.version });
      expect(refused.status).toBe(403);
      expect(refused.body.code).toBe('SELF_REVIEW');
      expect((await reviewer.post(`${reportsUrl(transactionId)}/${ownerDraft.body._id}/verify`).send({ version: ownerDraft.body.version })).status).toBe(200);

      // A reviewer who edits a draft becomes a contributor and can no longer verify it.
      const draft = await alphaDraft(officer, transactionId, procurementId);
      const reviewer2 = await signedIn(EMAIL.reviewer2);
      expect((await reviewer2.patch(`${reportsUrl(transactionId)}/${draft.versionId}`).send({ version: draft.version, summary: 'Edited.' })).status).toBe(403);
      const officer2 = await signedIn(EMAIL.officer2);
      const edited = await officer2.patch(`${reportsUrl(transactionId)}/${draft.versionId}`).send({ version: draft.version, summary: 'Edited by a second officer.' }).expect(200);
      expect((await officer2.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: edited.body.version })).status).toBe(403);
      const ok = await reviewer2.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: edited.body.version }).expect(200);
      expect(ok.body.verifiedBy.firstName).toBe('Kemi');
    });

    it('also refuses to publish a report the person wrote', async () => {
      const { officer, owner, transactionId } = await setUp();
      const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT, findings: [{ statement: 'Seen.', basis: 'OBSERVED' }] }).expect(201);
      const verified = await owner.post(`${reportsUrl(transactionId)}/${first.body._id}/verify`).send({ version: first.body.version }).expect(200);
      // The owner verified it, which is allowed: they did not write it. A contributor cannot publish.
      const edited = await owner.post(`${reportsUrl(transactionId)}/${first.body._id}/return`).send({ version: verified.body.version, reason: 'Check the wording.' }).expect(200);
      await owner.patch(`${reportsUrl(transactionId)}/${first.body._id}`).send({ version: edited.body.version, summary: 'Owner tidied it.' }).expect(200);
      const reviewer = await signedIn(EMAIL.reviewer);
      const reverified = await reviewer.post(`${reportsUrl(transactionId)}/${first.body._id}/verify`).send({ version: edited.body.version + 1 }).expect(200);
      expect((await owner.post(`${reportsUrl(transactionId)}/${first.body._id}/publish`).send({ version: reverified.body.version })).status).toBe(403);
    });
  });

  describe('R7, R10, R11: what a report needs before it can be verified', () => {
    it('R11: a finding that gives a volume, completion or milestone needs evidence', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
      const saved = await officer
        .patch(`${reportsUrl(transactionId)}/${first.body._id}`)
        .send({ version: first.body.version, findings: [{ statement: '80 t counted.', basis: 'OBSERVED', volumeInput: '80', volumeUnit: 'TONNE' }] })
        .expect(200);
      const refused = await reviewer.post(`${reportsUrl(transactionId)}/${first.body._id}/verify`).send({ version: saved.body.version });
      expect(refused.status).toBe(400);
      expect(refused.body.message).toMatch(/evidence/);
      const milestoneOnly = await officer
        .patch(`${reportsUrl(transactionId)}/${first.body._id}`)
        .send({ version: saved.body.version, findings: [{ statement: 'Bought.', basis: 'DOCUMENTED', milestoneIds: [procurementId] }] })
        .expect(200);
      expect((await reviewer.post(`${reportsUrl(transactionId)}/${first.body._id}/verify`).send({ version: milestoneOnly.body.version })).status).toBe(400);
    });

    it('a report with no findings cannot be verified', async () => {
      const { officer, reviewer, transactionId } = await setUp();
      const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
      expect((await reviewer.post(`${reportsUrl(transactionId)}/${first.body._id}/verify`).send({ version: first.body.version })).status).toBe(400);
    });

    it('R10: a stated finding cannot say procurement is complete or mark a milestone met', async () => {
      const { officer, transactionId, procurementId } = await setUp();
      const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
      for (const finding of [
        { statement: 'We finished.', basis: 'STATED', procurementComplete: true },
        { statement: 'Done.', basis: 'STATED', milestoneIds: [procurementId] },
      ]) {
        const refused = await officer.patch(`${reportsUrl(transactionId)}/${first.body._id}`).send({ version: first.body.version, findings: [finding] });
        expect(refused.status).toBe(400);
      }
    });

    it('R7: a verified report is returned to draft with a reason, and the reason is kept', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const draft = await alphaDraft(officer, transactionId, procurementId);
      const verified = await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version }).expect(200);
      expect((await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/return`).send({ version: verified.body.version, reason: '   ' })).status).toBe(400);
      const returned = await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/return`).send({ version: verified.body.version, reason: 'The receipt is for another date.' }).expect(200);
      expect(returned.body).toMatchObject({ status: 'DRAFT', verifiedBy: null });
      expect(returned.body.returns).toEqual([expect.objectContaining({ reason: 'The receipt is for another date.' })]);
      // It can be edited again, and a verified report cannot be edited.
      const edited = await officer.patch(`${reportsUrl(transactionId)}/${draft.versionId}`).send({ version: returned.body.version, summary: 'Corrected.' }).expect(200);
      const again = await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: edited.body.version }).expect(200);
      expect((await officer.patch(`${reportsUrl(transactionId)}/${draft.versionId}`).send({ version: again.body.version, summary: 'Too late.' })).status).toBe(409);
      expect((await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/return`).send({ version: 0, reason: 'x' })).status).toBe(409);
    });

    it('R7: only a draft can be verified and only a verified report can be published', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const draft = await alphaDraft(officer, transactionId, procurementId);
      expect((await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/publish`).send({ version: draft.version })).status).toBe(409);
      const verified = await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version }).expect(200);
      expect((await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: verified.body.version })).status).toBe(409);
    });

    it('answers a clash between two reviewers with a stale-record message, so only one wins', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const reviewer2 = await signedIn(EMAIL.reviewer2);
      const draft = await alphaDraft(officer, transactionId, procurementId);
      const results = await Promise.all([
        reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version }),
        reviewer2.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    });
  });

  describe('R13, R32, R33: amendments and later visits', () => {
    it('R13: an amendment is a new version; the earlier one stays visible until the new one is published', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const published = await publishAlpha(officer, reviewer, transactionId, procurementId);
      expect((await officer.post(`${reportsUrl(transactionId)}/${published.versionId}/amend`).send({ reason: ' ' })).status).toBe(400);
      const amended = await officer.post(`${reportsUrl(transactionId)}/${published.versionId}/amend`).send({ reason: 'The count was 85 t, not 80 t.' }).expect(201);
      expect(amended.body).toMatchObject({ versionNumber: 2, status: 'DRAFT', amendmentReason: 'The count was 85 t, not 80 t.', current: false });
      expect(amended.body.findings).toHaveLength(2);
      expect(amended.body._reportId).toBe(published.versionId);

      const investor = await signedIn(EMAIL.investorA);
      const before = (await investor.get(`/portfolio/transactions/${transactionId}/reports`).expect(200)).body;
      expect(before).toHaveLength(1);
      expect(before[0].versionNumber).toBe(1);

      expect((await officer.post(`${reportsUrl(transactionId)}/${published.versionId}/amend`).send({ reason: 'Again.' })).status).toBe(409);
      expect((await officer.patch(`${reportsUrl(transactionId)}/${published.versionId}`).send({ version: published.publishedVersion, summary: 'Edit a published one.' })).status).toBe(409);

      const findings = amended.body.findings.map((finding: { statement: string; basis: string; volume: { quantity: number } | null; evidenceIds: string[]; procurementComplete: boolean; milestoneIds: string[] }) => ({
        statement: finding.statement,
        basis: finding.basis,
        ...(finding.volume ? { volumeInput: String(finding.volume.quantity / 1000 + (finding.basis === 'OBSERVED' ? 5 : 0)), volumeUnit: 'TONNE' } : {}),
        procurementComplete: finding.procurementComplete,
        milestoneIds: finding.milestoneIds,
        evidenceIds: finding.evidenceIds,
      }));
      const edited = await officer.patch(`${reportsUrl(transactionId)}/${amended.body._id}`).send({ version: amended.body.version, findings }).expect(200);
      const verified = await reviewer.post(`${reportsUrl(transactionId)}/${amended.body._id}/verify`).send({ version: edited.body.version }).expect(200);
      await reviewer.post(`${reportsUrl(transactionId)}/${amended.body._id}/publish`).send({ version: verified.body.version }).expect(200);

      const after = (await investor.get(`/portfolio/transactions/${transactionId}/reports`).expect(200)).body;
      expect(after.map((report: { versionNumber: number; current: boolean }) => [report.versionNumber, report.current])).toEqual([[2, true], [1, false]]);
      expect((await investor.get(`/portfolio/transactions/${transactionId}`).expect(200)).body.verification.verifiedVolume.quantity).toBe(85_000);
      // The earlier version's evidence is still readable.
      await investor.get(`/portfolio/transactions/${transactionId}/reports/evidence/${published.evidenceId}/file`).expect(200);
      const actions = (await activity.find({ _targetTransactionId: new Types.ObjectId(transactionId) }).lean()).map((record) => record.action);
      expect(actions).toContain(ActivityAction.ReportAmended);
    });

    it('R13: only the latest published version can be amended, and a draft cannot be amended', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const draft = await alphaDraft(officer, transactionId, procurementId);
      expect((await officer.post(`${reportsUrl(transactionId)}/${draft.versionId}/amend`).send({ reason: 'No.' })).status).toBe(409);
      const verified = await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version }).expect(200);
      await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/publish`).send({ version: verified.body.version }).expect(200);
      const v2 = await officer.post(`${reportsUrl(transactionId)}/${draft.versionId}/amend`).send({ reason: 'Fix.' }).expect(201);
      await officer.post(`${reportsUrl(transactionId)}/${v2.body._id}/archive`).send({ version: v2.body.version }).expect(204);
      // The archived draft no longer blocks a new amendment, and a published version stays on record.
      await officer.post(`${reportsUrl(transactionId)}/${draft.versionId}/amend`).send({ reason: 'Fix again.' }).expect(201);
      expect((await officer.post(`${reportsUrl(transactionId)}/${draft.versionId}/archive`).send({ version: 0 })).status).toBe(409);
    });

    it('R32 and R33: a later visit is a new report and its figure replaces the earlier one; they are never added together', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      await publishAlpha(officer, reviewer, transactionId, procurementId);
      const second = await officer.post(reportsUrl(transactionId)).send({ visitDate: LATER_VISIT }).expect(201);
      const evidence = (await upload(officer, transactionId, second.body._id, PDF).expect(201)).body;
      const saved = await officer
        .patch(`${reportsUrl(transactionId)}/${second.body._id}`)
        .send({ version: second.body.version, findings: [{ statement: '100 t counted.', basis: 'OBSERVED', volumeInput: '100', volumeUnit: 'TONNE', evidenceIds: [evidence._id] }] })
        .expect(200);
      const verified = await reviewer.post(`${reportsUrl(transactionId)}/${second.body._id}/verify`).send({ version: saved.body.version }).expect(200);
      await reviewer.post(`${reportsUrl(transactionId)}/${second.body._id}/publish`).send({ version: verified.body.version }).expect(200);
      const view = (await officer.get(`/transactions/${transactionId}`).expect(200)).body;
      expect(view.verification).toMatchObject({ verifiedVolume: { quantity: 100_000 }, shortfallBasisPoints: 0, publishedReportCount: 2 });
      expect(view.verification.lastVerifiedDate).toBe(LATER_VISIT);
      // The first report stays in the history, and both are current for their own visit.
      const list = (await officer.get(reportsUrl(transactionId)).expect(200)).body;
      expect(list.map((report: { visitDate: string; current: boolean }) => [report.visitDate, report.current])).toEqual([[LATER_VISIT, true], [VISIT, true]]);
    });
  });

  describe('who can do what, and who can see what', () => {
    it('only holders of monitoring.record write, and only holders of report.review return, verify and publish', async () => {
      const { officer, owner, reviewer, transactionId, procurementId } = await setUp();
      const draft = await alphaDraft(officer, transactionId, procurementId);
      expect((await reviewer.post(reportsUrl(transactionId)).send({ visitDate: VISIT })).status).toBe(403);
      expect((await reviewer.patch(`${reportsUrl(transactionId)}/${draft.versionId}`).send({ version: draft.version, summary: 'x' })).status).toBe(403);
      expect((await upload(reviewer, transactionId, draft.versionId, PDF)).status).toBe(403);
      expect((await officer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version })).status).toBe(403);
      expect((await officer.post(`${reportsUrl(transactionId)}/${draft.versionId}/return`).send({ version: draft.version, reason: 'x' })).status).toBe(403);
      expect((await officer.post(`${reportsUrl(transactionId)}/${draft.versionId}/publish`).send({ version: draft.version })).status).toBe(403);
      expect((await owner.get(reportsUrl(transactionId))).status).toBe(200);
      expect((await reviewer.get(reportsUrl(transactionId))).status).toBe(200);
    });

    it('R5: investors and investees cannot record, verify or upload, and signed-out callers get 401', async () => {
      const { officer, transactionId, procurementId } = await setUp();
      const draft = await alphaDraft(officer, transactionId, procurementId);
      for (const email of [EMAIL.investorA, EMAIL.alpha]) {
        const browser = await signedIn(email);
        expect((await browser.get(reportsUrl(transactionId))).status, email).toBe(403);
        expect((await browser.post(reportsUrl(transactionId)).send({ visitDate: VISIT })).status, email).toBe(403);
        expect((await browser.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: 0 })).status, email).toBe(403);
        expect((await upload(browser, transactionId, draft.versionId, PDF)).status, email).toBe(403);
        expect((await browser.get(`${reportsUrl(transactionId)}/evidence/${draft.evidenceId}/file`)).status, email).toBe(403);
      }
      expect((await t.webAgent().get(reportsUrl(transactionId))).status).toBe(401);
      expect((await t.webAgent().get(`/portfolio/transactions/${transactionId}/reports`)).status).toBe(401);
    });

    it('R1, R2, R6: an investor without a position, another investee, and the wrong portal all get "not found" or refused', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const published = await publishAlpha(officer, reviewer, transactionId, procurementId);
      const investorC = await signedIn(EMAIL.investorC);
      const horizon = await signedIn(EMAIL.horizon);
      const unknown = '64b7f0f2a1b2c3d4e5f60718';
      for (const [browser, base] of [[investorC, '/portfolio'], [horizon, '/my']] as const) {
        expect((await browser.get(`${base}/transactions/${transactionId}/reports`)).body).toEqual(NOT_FOUND);
        expect((await browser.get(`${base}/transactions/${transactionId}/reports/evidence/${published.evidenceId}/file`)).body).toEqual(NOT_FOUND);
        expect((await browser.get(`${base}/transactions/${unknown}/reports`)).body).toEqual(NOT_FOUND);
      }
      const investorA = await signedIn(EMAIL.investorA);
      expect((await investorA.get(`/my/transactions/${transactionId}/reports`)).status).toBe(403);
    });

    it('R6: evidence asked for under a different transaction behaves as if it does not exist', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const published = await publishAlpha(officer, reviewer, transactionId, procurementId);
      const other = (
        await officer
          .post('/transactions')
          .send({ _investeeOrganizationId: idOf(alpha), activity: 'A second trade', commodity: 'SOYBEANS', startDate: START, expectedVolumeInput: '10', expectedVolumeUnit: 'TONNE', procurementPriceInput: '1', projectedSellingPriceInput: '2' })
          .expect(201)
      ).body._id as string;
      expect((await officer.get(`${reportsUrl(other)}/evidence/${published.evidenceId}/file`)).body).toEqual(NOT_FOUND);
      const alphaBrowser = await signedIn(EMAIL.alpha);
      expect((await alphaBrowser.get(`/my/transactions/${other}/reports/evidence/${published.evidenceId}/file`)).body).toEqual(NOT_FOUND);
    });
  });

  describe('evidence files', () => {
    it('stores a PDF as it is, privately, and lets staff read a draft file', async () => {
      const { officer, transactionId } = await setUp();
      const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
      const stored = (await upload(officer, transactionId, first.body._id, PDF, '../../warehouse receipt.pdf').expect(201)).body;
      expect(stored).toMatchObject({ fileName: 'warehouse receipt.pdf', contentType: 'application/pdf', sizeBytes: PDF.length, archived: false });
      expect(JSON.stringify(stored)).not.toMatch(/storageKey|cloudinary|http/i);
      expect(t.storage.files.size).toBe(1);
      const file = await officer.get(`${reportsUrl(transactionId)}/evidence/${stored._id}/file`).expect(200);
      expect(Buffer.from(file.body)).toEqual(PDF);
    });

    it('decides the type from the content: a text file named .pdf is refused and nothing is stored', async () => {
      const { officer, transactionId } = await setUp();
      const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
      const refused = await upload(officer, transactionId, first.body._id, Buffer.from('just some text'), 'receipt.pdf', 'application/pdf');
      expect(refused.status).toBe(400);
      expect(refused.body.message).toMatch(/Only PDF, JPEG and PNG/);
      expect((await upload(officer, transactionId, first.body._id, Buffer.alloc(0))).status).toBe(400);
      expect(t.storage.files.size).toBe(0);
    });

    it('refuses a file over 10 MB', async () => {
      const { officer, transactionId } = await setUp();
      const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
      const refused = await upload(officer, transactionId, first.body._id, Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]));
      expect(refused.status).toBe(413);
      expect(t.storage.files.size).toBe(0);
    });

    it('shrinks a large photograph to about 250KB', async () => {
      const { officer, transactionId } = await setUp();
      const first = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
      const width = 1600;
      const height = 1100;
      const pixels = Buffer.alloc(width * height * 3);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const at = (y * width + x) * 3;
          pixels[at] = (x * 3 + y) & 255;
          pixels[at + 1] = (x ^ y) & 255;
          pixels[at + 2] = ((x * y) >> 4) & 255;
        }
      }
      const photo = await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
      const stored = (await upload(officer, transactionId, first.body._id, photo, 'warehouse.png', 'image/png').expect(201)).body;
      expect(stored.contentType).toBe('image/jpeg');
      expect(stored.sizeBytes).toBeLessThan(photo.length);
      expect(stored.sizeBytes).toBeLessThanOrEqual(250 * 1024 * 1.5);
    });

    it('accepts evidence only on a draft', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const draft = await alphaDraft(officer, transactionId, procurementId);
      await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version }).expect(200);
      expect((await upload(officer, transactionId, draft.versionId, PDF)).status).toBe(409);
    });

    it('refuses evidence that belongs to another report or does not exist when saving findings', async () => {
      const { officer, transactionId } = await setUp();
      const one = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT }).expect(201);
      const two = await officer.post(reportsUrl(transactionId)).send({ visitDate: LATER_VISIT }).expect(201);
      const stored = (await upload(officer, transactionId, one.body._id, PDF).expect(201)).body;
      for (const evidenceIds of [[stored._id], ['64b7f0f2a1b2c3d4e5f60718']]) {
        const refused = await officer
          .patch(`${reportsUrl(transactionId)}/${two.body._id}`)
          .send({ version: two.body.version, findings: [{ statement: 'x', basis: 'DOCUMENTED', evidenceIds }] });
        expect(refused.status).toBe(400);
      }
    });

    it('archiving evidence takes it out of draft findings; verified and published versions keep theirs', async () => {
      const { officer, reviewer, transactionId, procurementId } = await setUp();
      const draft = await alphaDraft(officer, transactionId, procurementId);
      await officer.post(`${reportsUrl(transactionId)}/evidence/${draft.evidenceId}/archive`).expect(204);
      const [report] = (await officer.get(reportsUrl(transactionId)).expect(200)).body;
      expect(report.findings[0].evidenceIds).toEqual([]);
      expect(report.evidence).toEqual([]);
      expect((await officer.post(`${reportsUrl(transactionId)}/evidence/${draft.evidenceId}/archive`)).body).toEqual(NOT_FOUND);

      const second = await publishAlpha(officer, reviewer, transactionId, procurementId);
      const refused = await officer.post(`${reportsUrl(transactionId)}/evidence/${second.evidenceId}/archive`);
      expect(refused.status).toBe(409);
      // Nothing is ever deleted from storage.
      expect(t.storage.files.size).toBe(2);
    });
  });

  describe('R36: a closed or archived transaction is read-only for reports', () => {
    it('refuses new reports, changes and uploads once the transaction is closed, but still shows what exists', async () => {
      const { officer, owner, reviewer, transactionId, procurementId, positionA } = await setUp();
      const draft = await alphaDraft(officer, transactionId, procurementId);
      const positionB = (await officer.get(`/transactions/${transactionId}`).expect(200)).body.positions.find((position: { _id: string }) => position._id !== positionA._id) as { _id: string };
      await reviewer.post(`/transactions/${transactionId}/positions/${positionA._id}/repayments`).send({ amountInput: '100000000', repaymentDate: VISIT }).expect(201);
      await reviewer.post(`/transactions/${transactionId}/positions/${positionB._id}/repayments`).send({ amountInput: '60000000', repaymentDate: VISIT }).expect(201);
      // R36: closing also needs every alert resolved (the schedule here is long past, so some are open).
      const alerts = (await owner.get(`/transactions/${transactionId}/alerts`).expect(200)).body as Array<{ _id: string; status: string }>;
      for (const alert of alerts.filter((item) => item.status === 'OPEN')) {
        await reviewer.post(`/transactions/${transactionId}/alerts/${alert._id}/resolve`).send({ note: 'Reviewed.' }).expect(200);
      }
      const current = (await owner.get(`/transactions/${transactionId}`).expect(200)).body;
      await owner.post(`/transactions/${transactionId}/close`).send({ version: current.version }).expect(200);
      const files = t.storage.files.size;
      expect((await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT })).status).toBe(409);
      expect((await officer.patch(`${reportsUrl(transactionId)}/${draft.versionId}`).send({ version: draft.version, summary: 'x' })).status).toBe(409);
      expect((await reviewer.post(`${reportsUrl(transactionId)}/${draft.versionId}/verify`).send({ version: draft.version })).status).toBe(409);
      expect((await upload(officer, transactionId, draft.versionId, PDF)).status).toBe(409);
      expect(t.storage.files.size).toBe(files);
      expect((await officer.get(reportsUrl(transactionId)).expect(200)).body).toHaveLength(1);
    });
  });

  describe('input checks', () => {
    it('refuses a visit before the start date, a foreign scheduled date, a foreign milestone, a bad volume and unknown fields', async () => {
      const { officer, transactionId } = await setUp();
      expect((await officer.post(reportsUrl(transactionId)).send({ visitDate: '2019-12-01T00:00:00.000Z' })).status).toBe(400);
      expect((await officer.post(reportsUrl(transactionId)).send({ visitDate: '2020-03-01T10:00:00.000Z' })).status).toBe(400);
      expect((await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT, monitoringDateId: '64b7f0f2a1b2c3d4e5f60718' })).status).toBe(400);
      expect((await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT, findings: [{ statement: 'x', basis: 'OBSERVED', milestoneIds: ['64b7f0f2a1b2c3d4e5f60718'] }] })).status).toBe(400);
      expect((await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT, findings: [{ statement: 'x', basis: 'OBSERVED', volumeInput: '1,5', volumeUnit: 'TONNE' }] })).status).toBe(400);
      expect((await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT, findings: [{ statement: 'x', basis: 'OBSERVED', volumeInput: '1.2345', volumeUnit: 'TONNE' }] })).status).toBe(400);
      expect((await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT, findings: [{ statement: 'x', basis: 'GUESSED' }] })).status).toBe(400);
      const created = await officer.post(reportsUrl(transactionId)).send({ visitDate: VISIT, status: 'PUBLISHED', verifiedBy: 'me' }).expect(201);
      expect(created.body.status).toBe('DRAFT');
      expect(created.body.verifiedBy).toBeNull();
    });
  });
});
