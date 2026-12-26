import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../src/auth/password/password-hasher.js';
import { ActivityAction } from '../src/entities/domains/activity/activity-action.enum.js';
import { ActivityRecord, type ActivityRecordDocument } from '../src/entities/domains/activity/activity-record.schema.js';
import { Agreement } from '../src/entities/domains/agreements/agreement.schema.js';
import { OrganizationDomain } from '../src/entities/domains/organizations/organization-domain.enum.js';
import { Organization, type OrganizationDocument } from '../src/entities/domains/organizations/organization.schema.js';
import { Alert } from '../src/entities/domains/alerts/alert.schema.js';
import { Recommendation } from '../src/entities/domains/alerts/recommendation.schema.js';
import { AlertsService } from '../src/domains/transactions/alerts/alerts.service.js';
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
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

describe('alerts, recommendations and tasks (R20 to R27, R34, R36, R38, R39, R41)', () => {
  let t: TestApp;
  let passwordHash: string;
  let organizations: Model<OrganizationDocument>;
  let users: Model<UserDocument>;
  let roles: Model<RoleDocument>;
  let activity: Model<ActivityRecordDocument>;
  let others: Model<unknown>[];
  let alertModel: Model<unknown>;
  let milestoneModel: Model<unknown>;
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


  const url = (transactionId: string) => `/transactions/${transactionId}`;

  /**
   * Alpha's sesame transaction with the README's shape: a procurement milestone and a monitoring visit that are
   * long past, a sale milestone far ahead, and an instalment of N40m due back to investor A that is past due.
   */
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
    const positionA = (await officer.post(`${url(transactionId)}/positions`).send({ _investorOrganizationId: idOf(investorA), capitalInput: '100000000' }).expect(201)).body as { _id: string };
    const positionB = (await officer.post(`${url(transactionId)}/positions`).send({ _investorOrganizationId: idOf(investorB), capitalInput: '60000000' }).expect(201)).body as { _id: string };
    const owner = await signedIn(EMAIL.owner);
    for (const [investor, reference] of [[investorA, 'AGR-A'], [investorB, 'AGR-B']] as const) {
      await owner.post(`${url(transactionId)}/agreements`).send({ _investorOrganizationId: idOf(investor), reference, startDate: START }).expect(201);
    }
    return { officer, owner, reviewer: await signedIn(EMAIL.reviewer), transactionId, positionA, positionB };
  }

  /** The README schedule on top of `setUp`. */
  async function withSchedule() {
    const base = await setUp();
    const { officer, transactionId, positionA } = base;
    const procurement = (await officer.post(`${url(transactionId)}/milestones`).send({ name: 'Procurement complete', kind: 'PROCUREMENT', dueDate: '2020-02-01T00:00:00.000Z' }).expect(201)).body as { _id: string };
    await officer.post(`${url(transactionId)}/milestones`).send({ name: 'Sale complete', kind: 'SALE', dueDate: '2099-01-01T00:00:00.000Z' }).expect(201);
    const visit = (await officer.post(`${url(transactionId)}/monitoring-dates`).send({ scheduledDate: '2020-03-01T00:00:00.000Z' }).expect(201)).body as { _id: string };
    const instalment = (await officer.post(`${url(transactionId)}/positions/${positionA._id}/instalments`).send({ dueDate: '2020-06-01T00:00:00.000Z', amountInput: '40000000' }).expect(201)).body as { _id: string };
    return { ...base, procurementId: procurement._id, visitId: visit._id, instalmentId: instalment._id };
  }

  interface AlertBody {
    _id: string;
    riskType: string;
    severity: string;
    status: string;
    readyToResolve: boolean;
    message: string;
    unpaid: { amount: number } | null;
    resolutionNote: string | null;
  }
  const alertsOf = async (browser: Browser, base: string): Promise<AlertBody[]> => (await browser.get(`${base}/alerts`).expect(200)).body as AlertBody[];
  const open = (alerts: AlertBody[]) => alerts.filter((alert) => alert.status === 'OPEN');
  const kinds = (alerts: AlertBody[]) => open(alerts).map((alert) => alert.riskType).sort();

  /** Publishes the README's Alpha report: 80 t observed with a receipt, 20 t only stated. It does not mark procurement met. */
  async function publishAlphaReport(officer: Browser, reviewer: Browser, transactionId: string, extra: { kilograms?: string; procurementComplete?: boolean } = {}) {
    const first = await officer.post(`${url(transactionId)}/reports`).send({ visitDate: VISIT }).expect(201);
    const versionId = first.body._id as string;
    const evidence = (await officer.post(`${url(transactionId)}/reports/${versionId}/evidence`).attach('file', PDF, { filename: 'receipt.pdf', contentType: 'application/pdf' }).expect(201)).body as { _id: string };
    const saved = await officer
      .patch(`${url(transactionId)}/reports/${versionId}`)
      .send({
        version: first.body.version,
        findings: [
          { statement: 'Sesame counted in the warehouse.', basis: 'OBSERVED', volumeInput: extra.kilograms ?? '80', volumeUnit: 'TONNE', procurementComplete: extra.procurementComplete ?? false, evidenceIds: [evidence._id] },
          { statement: 'Supplier will deliver the remaining 20 t.', basis: 'STATED', volumeInput: '20', volumeUnit: 'TONNE' },
        ],
      })
      .expect(200);
    const verified = await reviewer.post(`${url(transactionId)}/reports/${versionId}/verify`).send({ version: saved.body.version }).expect(200);
    await reviewer.post(`${url(transactionId)}/reports/${versionId}/publish`).send({ version: verified.body.version }).expect(200);
    return versionId;
  }

  const repay = (browser: Browser, transactionId: string, positionId: string, amountInput: string) =>
    browser.post(`${url(transactionId)}/positions/${positionId}/repayments`).send({ amountInput, repaymentDate: '2020-07-01T00:00:00.000Z' });

  beforeAll(async () => {
    t = await createTestApp();
    const get = <T>(token: unknown) => t.moduleRef.get<T>(token as never, { strict: false });
    organizations = get(getModelToken(Organization.name));
    users = get(getModelToken(User.name));
    roles = get(getModelToken(Role.name));
    activity = get(getModelToken(ActivityRecord.name));
    others = [Transaction, Position, Agreement, Milestone, MonitoringDate, Instalment, RepaymentEntry, MonitoringReport, EvidenceFile, Alert, Recommendation].map((model) => get<Model<unknown>>(getModelToken(model.name)));
    alertModel = get<Model<unknown>>(getModelToken(Alert.name));
    milestoneModel = get<Model<unknown>>(getModelToken(Milestone.name));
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
  describe('R22 to R25: what raises an alert, and one open alert per risk', () => {
    it('R22, R23, R24: a past milestone, instalment and monitoring date each raise an alert', async () => {
      const { owner, transactionId } = await withSchedule();
      const alerts = await alertsOf(owner, url(transactionId));
      expect(kinds(alerts)).toEqual(['MILESTONE_OVERDUE', 'MONITORING_OVERDUE', 'REPAYMENT_OVERDUE']);
      const byKind = Object.fromEntries(alerts.map((alert) => [alert.riskType, alert]));
      // R39: an overdue repayment is HIGH; the others are MEDIUM.
      expect(byKind.REPAYMENT_OVERDUE).toMatchObject({ severity: 'HIGH', unpaid: { amount: 4_000_000_000 } });
      expect(byKind.MILESTONE_OVERDUE).toMatchObject({ severity: 'MEDIUM' });
      expect(byKind.MONITORING_OVERDUE).toMatchObject({ severity: 'MEDIUM' });
    });

    it('does not raise a milestone alert for one that is not yet due, or an instalment not yet due', async () => {
      const { officer, owner, transactionId, positionA } = await setUp();
      await officer.post(`${url(transactionId)}/milestones`).send({ name: 'Sale complete', kind: 'SALE', dueDate: '2099-01-01T00:00:00.000Z' }).expect(201);
      await officer.post(`${url(transactionId)}/positions/${positionA._id}/instalments`).send({ dueDate: '2099-02-01T00:00:00.000Z', amountInput: '1000' }).expect(201);
      expect(await alertsOf(owner, url(transactionId))).toEqual([]);
    });

    it('R20, R21, R39: the README walkthrough raises a HIGH 20% shortfall once the report is published, beside the milestone alert', async () => {
      const { officer, reviewer, owner, transactionId } = await withSchedule();
      expect(kinds(await alertsOf(owner, url(transactionId)))).not.toContain('SHORTFALL');
      await publishAlphaReport(officer, reviewer, transactionId);
      const alerts = await alertsOf(owner, url(transactionId));
      expect(kinds(alerts)).toEqual(['MILESTONE_OVERDUE', 'MONITORING_OVERDUE', 'REPAYMENT_OVERDUE', 'SHORTFALL']);
      const shortfall = alerts.find((alert) => alert.riskType === 'SHORTFALL')!;
      expect(shortfall).toMatchObject({ severity: 'HIGH', status: 'OPEN', message: 'The verified volume is 20% below the expected volume.' });
    });

    it('R20: a shortfall is not assessed while the procurement date is ahead and procurement is not reported complete', async () => {
      const { officer, reviewer, owner, transactionId } = await setUp();
      await officer.post(`${url(transactionId)}/milestones`).send({ name: 'Procurement complete', kind: 'PROCUREMENT', dueDate: '2099-02-01T00:00:00.000Z' }).expect(201);
      await publishAlphaReport(officer, reviewer, transactionId);
      expect(await alertsOf(owner, url(transactionId))).toEqual([]);
    });

    it('R20, R39: reporting procurement complete assesses it at once; 15% over a 10% threshold is MEDIUM', async () => {
      const { officer, reviewer, owner, transactionId } = await setUp();
      await officer.post(`${url(transactionId)}/milestones`).send({ name: 'Procurement complete', kind: 'PROCUREMENT', dueDate: '2099-02-01T00:00:00.000Z' }).expect(201);
      await publishAlphaReport(officer, reviewer, transactionId, { kilograms: '85', procurementComplete: true });
      const [alert] = open(await alertsOf(owner, url(transactionId)));
      expect(alert).toMatchObject({ riskType: 'SHORTFALL', severity: 'MEDIUM', message: 'The verified volume is 15% below the expected volume.' });
    });

    it('R21: changing the threshold re-evaluates, and a shortfall that no longer exceeds it is ready to resolve (R34)', async () => {
      const { officer, owner, reviewer, transactionId } = await withSchedule();
      await publishAlphaReport(officer, reviewer, transactionId);
      const detail = (await owner.get(url(transactionId)).expect(200)).body as { version: number };
      await officer.patch(url(transactionId)).send({ version: detail.version, shortfallThresholdBasisPoints: 1500 }).expect(200);
      const shortfall = (await alertsOf(owner, url(transactionId))).find((alert) => alert.riskType === 'SHORTFALL')!;
      // 20% against a 15% threshold: still raised, but under twice the threshold, so MEDIUM now.
      expect(shortfall).toMatchObject({ status: 'OPEN', severity: 'MEDIUM', readyToResolve: false });
      const again = (await owner.get(url(transactionId)).expect(200)).body as { version: number };
      await officer.patch(url(transactionId)).send({ version: again.version, shortfallThresholdBasisPoints: 2000 }).expect(200);
      const cleared = (await alertsOf(owner, url(transactionId))).find((alert) => alert.riskType === 'SHORTFALL')!;
      expect(cleared).toMatchObject({ status: 'OPEN', readyToResolve: true });
    });

    it('R25: evaluating many times, even at the same moment, never makes a second open alert for a risk', async () => {
      const { owner, transactionId } = await withSchedule();
      const service = t.moduleRef.get(AlertsService);
      await Promise.all(Array.from({ length: 6 }, () => service.evaluate(new Types.ObjectId(transactionId))));
      await service.evaluate(new Types.ObjectId(transactionId));
      const alerts = await alertsOf(owner, url(transactionId));
      expect(open(alerts)).toHaveLength(3);
      expect(await alertModel.countDocuments({ _transactionId: new Types.ObjectId(transactionId) })).toBe(3);
    });
  });

  describe('R26, R34: resolving', () => {
    it('R26: resolving needs alert.resolve and a note; it stays in history; the same alert cannot be resolved twice', async () => {
      const { officer, reviewer, owner, transactionId } = await withSchedule();
      const [alert] = open(await alertsOf(owner, url(transactionId)));
      const target = `${url(transactionId)}/alerts/${alert!._id}/resolve`;
      expect((await officer.post(target).send({ note: 'Handled.' })).status).toBe(403);
      expect((await reviewer.post(target).send({ note: '   ' })).status).toBe(400);
      expect((await reviewer.post(target).send({})).status).toBe(400);
      const resolved = await reviewer.post(target).send({ note: 'The investee sent proof.' }).expect(200);
      expect(resolved.body).toMatchObject({ status: 'RESOLVED', resolutionNote: 'The investee sent proof.', resolvedBy: { firstName: 'Ngozi' } });
      expect((await reviewer.post(target).send({ note: 'Again.' })).status).toBe(409);
      const history = await alertsOf(owner, url(transactionId));
      expect(history.find((item) => item._id === alert!._id)).toMatchObject({ status: 'RESOLVED' });
      expect((await activity.find({ action: ActivityAction.AlertResolved }).lean()).length).toBe(1);
    });

    it('R34: paying the instalment flags the repayment alert ready to resolve but leaves it open until a person resolves it', async () => {
      const { reviewer, owner, transactionId, positionA } = await withSchedule();
      await repay(reviewer, transactionId, positionA._id, '40000000').expect(201);
      const alert = (await alertsOf(owner, url(transactionId))).find((item) => item.riskType === 'REPAYMENT_OVERDUE')!;
      expect(alert).toMatchObject({ status: 'OPEN', readyToResolve: true });
      await reviewer.post(`${url(transactionId)}/alerts/${alert._id}/resolve`).send({ note: 'Paid in full.' }).expect(200);
      expect(kinds(await alertsOf(owner, url(transactionId)))).not.toContain('REPAYMENT_OVERDUE');
    });

    it('does not hide a risk that is still real: the next evaluation raises a new alert for it, and the resolved one stays', async () => {
      const { reviewer, owner, transactionId } = await withSchedule();
      const milestone = open(await alertsOf(owner, url(transactionId))).find((alert) => alert.riskType === 'MILESTONE_OVERDUE')!;
      await reviewer.post(`${url(transactionId)}/alerts/${milestone._id}/resolve`).send({ note: 'Noted.' }).expect(200);
      await t.moduleRef.get(AlertsService).evaluate(new Types.ObjectId(transactionId));
      const alerts = await alertsOf(owner, url(transactionId));
      expect(alerts.filter((alert) => alert.riskType === 'MILESTONE_OVERDUE').map((alert) => alert.status).sort()).toEqual(['OPEN', 'RESOLVED']);
    });

    it('R12, R37: a milestone a published report marks met raises no alert, and an amendment re-evaluates (R41)', async () => {
      const { officer, reviewer, owner, transactionId, procurementId } = await withSchedule();
      const first = await officer.post(`${url(transactionId)}/reports`).send({ visitDate: VISIT }).expect(201);
      const evidence = (await officer.post(`${url(transactionId)}/reports/${first.body._id}/evidence`).attach('file', PDF, { filename: 'receipt.pdf', contentType: 'application/pdf' }).expect(201)).body as { _id: string };
      const saved = await officer
        .patch(`${url(transactionId)}/reports/${first.body._id}`)
        .send({ version: first.body.version, findings: [{ statement: 'Procured.', basis: 'DOCUMENTED', milestoneIds: [procurementId], evidenceIds: [evidence._id] }] })
        .expect(200);
      // A draft changes nothing (R12).
      expect(kinds(await alertsOf(owner, url(transactionId)))).toContain('MILESTONE_OVERDUE');
      const verified = await reviewer.post(`${url(transactionId)}/reports/${first.body._id}/verify`).send({ version: saved.body.version }).expect(200);
      await reviewer.post(`${url(transactionId)}/reports/${first.body._id}/publish`).send({ version: verified.body.version }).expect(200);
      const afterPublish = await alertsOf(owner, url(transactionId));
      expect(afterPublish.find((alert) => alert.riskType === 'MILESTONE_OVERDUE')).toMatchObject({ status: 'OPEN', readyToResolve: true });

      // R41: an amendment that withdraws the claim, once published, makes the risk real again.
      const amended = await officer.post(`${url(transactionId)}/reports/${first.body._id}/amend`).send({ reason: 'The delivery was not procurement.' }).expect(201);
      const edited = await officer
        .patch(`${url(transactionId)}/reports/${amended.body._id}`)
        .send({ version: amended.body.version, findings: [{ statement: 'A delivery arrived.', basis: 'DOCUMENTED', evidenceIds: [evidence._id] }] })
        .expect(200);
      const second = await reviewer.post(`${url(transactionId)}/reports/${amended.body._id}/verify`).send({ version: edited.body.version }).expect(200);
      await reviewer.post(`${url(transactionId)}/reports/${amended.body._id}/publish`).send({ version: second.body.version }).expect(200);
      expect(open(await alertsOf(owner, url(transactionId))).find((alert) => alert.riskType === 'MILESTONE_OVERDUE')).toMatchObject({ readyToResolve: false });
    });
  });

  describe('R36: closing needs every alert resolved', () => {
    it('refuses to close while an alert is open, and closes once they are resolved', async () => {
      const { reviewer, owner, transactionId, positionA, positionB } = await withSchedule();
      await repay(reviewer, transactionId, positionA._id, '100000000').expect(201);
      await repay(reviewer, transactionId, positionB._id, '60000000').expect(201);
      const detail = () => owner.get(url(transactionId)).then((response) => response.body as { version: number });
      const refused = await owner.post(`${url(transactionId)}/close`).send({ version: (await detail()).version });
      expect(refused.status).toBe(409);
      expect(refused.body.message).toMatch(/Resolve every open alert/);
      for (const alert of open(await alertsOf(owner, url(transactionId)))) {
        await reviewer.post(`${url(transactionId)}/alerts/${alert._id}/resolve`).send({ note: 'Reviewed.' }).expect(200);
      }
      await owner.post(`${url(transactionId)}/close`).send({ version: (await detail()).version }).expect(200);
      // A closed transaction is read-only: evaluating it raises nothing.
      await t.moduleRef.get(AlertsService).evaluate(new Types.ObjectId(transactionId));
      expect(open(await alertsOf(owner, url(transactionId)))).toEqual([]);
    });
  });

  describe('R36: a close and an evaluation at the same moment', () => {
    it('never leaves a closed transaction with an open alert, whichever of the two wins', async () => {
      const { reviewer, owner, transactionId, positionA, positionB } = await withSchedule();
      await repay(reviewer, transactionId, positionA._id, '100000000').expect(201);
      await repay(reviewer, transactionId, positionB._id, '60000000').expect(201);
      for (const alert of open(await alertsOf(owner, url(transactionId)))) {
        await reviewer.post(`${url(transactionId)}/alerts/${alert._id}/resolve`).send({ note: 'Reviewed.' }).expect(200);
      }
      const service = t.moduleRef.get(AlertsService);
      const version = (await owner.get(url(transactionId))).body.version as number;
      // The risks are still real, so an evaluation raises them again while the close is being decided.
      const [closed] = await Promise.all([
        owner.post(`${url(transactionId)}/close`).send({ version }),
        service.evaluate(new Types.ObjectId(transactionId)),
        service.evaluate(new Types.ObjectId(transactionId)),
      ]);
      const status = (await owner.get(url(transactionId))).body.status as string;
      const openAlerts = await alertModel.countDocuments({ _transactionId: new Types.ObjectId(transactionId), status: 'OPEN' });
      if (status === 'CLOSED') {
        expect(closed.status).toBe(200);
        expect(openAlerts).toBe(0);
      } else {
        expect(closed.status).toBe(409);
        expect(openAlerts).toBeGreaterThan(0);
      }
    });
  });

  describe('R1, R2, R24, R27: who sees which alert', () => {
    it('R24: the monitoring alert is for Vouchline only', async () => {
      const { transactionId } = await withSchedule();
      const investor = await signedIn(EMAIL.investorA);
      const investee = await signedIn(EMAIL.alpha);
      expect(kinds(await alertsOf(investor, `/portfolio/transactions/${transactionId}`))).not.toContain('MONITORING_OVERDUE');
      expect(kinds(await alertsOf(investee, `/my/transactions/${transactionId}`))).toEqual(['MILESTONE_OVERDUE', 'REPAYMENT_OVERDUE']);
    });

    it('R1: a repayment alert is seen by its own investor and the investee, never by another investor in the transaction', async () => {
      const { transactionId } = await withSchedule();
      const a = await signedIn(EMAIL.investorA);
      const b = await signedIn(EMAIL.investorB);
      expect(kinds(await alertsOf(a, `/portfolio/transactions/${transactionId}`))).toEqual(['MILESTONE_OVERDUE', 'REPAYMENT_OVERDUE']);
      expect(kinds(await alertsOf(b, `/portfolio/transactions/${transactionId}`))).toEqual(['MILESTONE_OVERDUE']);
      const bodies = JSON.stringify(await alertsOf(b, `/portfolio/transactions/${transactionId}`));
      expect(bodies).not.toContain('40000000');
      expect(bodies).not.toContain('4000000000');
    });

    it('R27: alert text names no investor and states no position', async () => {
      const { officer, reviewer, transactionId } = await withSchedule();
      await publishAlphaReport(officer, reviewer, transactionId);
      const alerts = await alertsOf(await signedIn(EMAIL.alpha), `/my/transactions/${transactionId}`);
      for (const alert of alerts) {
        expect(alert.message).not.toMatch(/Investor [AB]/);
      }
    });

    it('R1, R2, R6: an investor with no position, another investee and a wrong portal are refused or told "not found"', async () => {
      const { transactionId } = await withSchedule();
      expect((await (await signedIn(EMAIL.investorC)).get(`/portfolio/transactions/${transactionId}/alerts`)).body).toEqual(NOT_FOUND);
      expect((await (await signedIn(EMAIL.horizon)).get(`/my/transactions/${transactionId}/alerts`)).body).toEqual(NOT_FOUND);
      expect((await (await signedIn(EMAIL.horizon)).get(`/my/transactions/${transactionId}/recommendations`)).body).toEqual(NOT_FOUND);
      expect((await (await signedIn(EMAIL.investorA)).get(`/my/transactions/${transactionId}/alerts`)).status).toBe(403);
      expect((await (await signedIn(EMAIL.alpha)).get(`${url(transactionId)}/alerts`)).status).toBe(403);
      expect((await t.webAgent().get(`${url(transactionId)}/alerts`)).status).toBe(401);
    });

    it('the dashboards count only the open alerts each organization may see', async () => {
      await withSchedule();
      const a = (await (await signedIn(EMAIL.investorA)).get('/portfolio/transactions/summary').expect(200)).body as { openAlertCount: number };
      const b = (await (await signedIn(EMAIL.investorB)).get('/portfolio/transactions/summary').expect(200)).body as { openAlertCount: number };
      const alpha = (await (await signedIn(EMAIL.alpha)).get('/my/transactions/summary').expect(200)).body as { openAlertCount: number };
      expect([a.openAlertCount, b.openAlertCount, alpha.openAlertCount]).toEqual([2, 1, 2]);
    });
  });

  describe('R35, R27: recommendations', () => {
    it('the officer writes one, the reviewer marks it done, and the investee and investors read it', async () => {
      const { officer, reviewer, transactionId } = await withSchedule();
      const created = await officer.post(`${url(transactionId)}/recommendations`).send({ text: 'Provide proof of delivery for the remaining 20 t.', dueDate: '2099-01-14T00:00:00.000Z' }).expect(201);
      expect(created.body).toMatchObject({ status: 'OPEN', dueDate: '2099-01-14T00:00:00.000Z', createdBy: { firstName: 'Tunde' } });
      for (const [email, base] of [[EMAIL.alpha, '/my'], [EMAIL.investorA, '/portfolio'], [EMAIL.investorB, '/portfolio']] as const) {
        const list = (await (await signedIn(email)).get(`${base}/transactions/${transactionId}/recommendations`).expect(200)).body as Array<{ text: string }>;
        expect(list.map((item) => item.text)).toEqual(['Provide proof of delivery for the remaining 20 t.']);
      }
      expect((await officer.post(`${url(transactionId)}/recommendations/${created.body._id}/done`).send({ version: created.body.version })).status).toBe(403);
      const done = await reviewer.post(`${url(transactionId)}/recommendations/${created.body._id}/done`).send({ version: created.body.version }).expect(200);
      expect(done.body).toMatchObject({ status: 'DONE', doneBy: { firstName: 'Ngozi' } });
      // Done cannot be edited, but can be reopened.
      expect((await officer.patch(`${url(transactionId)}/recommendations/${created.body._id}`).send({ version: done.body.version, text: 'New words.' })).status).toBe(409);
      const reopened = await reviewer.post(`${url(transactionId)}/recommendations/${created.body._id}/reopen`).send({ version: done.body.version }).expect(200);
      expect(reopened.body).toMatchObject({ status: 'OPEN', doneBy: null });
      const actions = (await activity.find({ _targetTransactionId: new Types.ObjectId(transactionId) }).lean()).map((record) => record.action);
      for (const action of [ActivityAction.RecommendationCreated, ActivityAction.RecommendationDone, ActivityAction.RecommendationReopened]) expect(actions).toContain(action);
    });

    it('only holders of monitoring.record write them; a bad date and a stale version are refused; archiving removes it from the list', async () => {
      const { officer, reviewer, transactionId } = await withSchedule();
      expect((await reviewer.post(`${url(transactionId)}/recommendations`).send({ text: 'Not allowed.' })).status).toBe(403);
      expect((await officer.post(`${url(transactionId)}/recommendations`).send({ text: '   ' })).status).toBe(400);
      expect((await officer.post(`${url(transactionId)}/recommendations`).send({ text: 'x', dueDate: '2099-01-14' })).status).toBe(400);
      const created = await officer.post(`${url(transactionId)}/recommendations`).send({ text: 'Send the weighbridge tickets.' }).expect(201);
      const edited = await officer.patch(`${url(transactionId)}/recommendations/${created.body._id}`).send({ version: created.body.version, text: 'Send the weighbridge tickets by Friday.' }).expect(200);
      expect((await officer.patch(`${url(transactionId)}/recommendations/${created.body._id}`).send({ version: created.body.version, text: 'Stale.' })).status).toBe(409);
      await officer.post(`${url(transactionId)}/recommendations/${created.body._id}/archive`).send({ version: edited.body.version }).expect(204);
      expect((await officer.get(`${url(transactionId)}/recommendations`).expect(200)).body).toEqual([]);
    });

    it('R36: a closed transaction takes no new recommendation', async () => {
      const { officer, reviewer, owner, transactionId, positionA, positionB } = await setUp();
      await repay(reviewer, transactionId, positionA._id, '100000000').expect(201);
      await repay(reviewer, transactionId, positionB._id, '60000000').expect(201);
      const detail = (await owner.get(url(transactionId)).expect(200)).body as { version: number };
      await owner.post(`${url(transactionId)}/close`).send({ version: detail.version }).expect(200);
      expect((await officer.post(`${url(transactionId)}/recommendations`).send({ text: 'Too late.' })).status).toBe(409);
    });
  });

  describe('the Tasks page', () => {
    it('lists reports awaiting review, and open alerts with the HIGH ones first, with counts', async () => {
      const { officer, reviewer, transactionId } = await withSchedule();
      await officer.post(`${url(transactionId)}/reports`).send({ visitDate: VISIT }).expect(201);
      const tasks = (await reviewer.get('/tasks').expect(200)).body as {
        counts: Record<string, number>;
        awaitingReview: { items: Array<{ status: string; investeeName: string; recordedByName: string }>; nextCursor: string | null };
        openAlerts: { items: Array<{ investeeName: string; alert: { severity: string } }>; nextCursor: string | null };
      };
      expect(tasks.counts).toEqual({ awaitingVerification: 1, awaitingPublication: 0, openAlerts: 3, highAlerts: 1, overdueMonitoring: 1 });
      expect(tasks.awaitingReview.items).toEqual([expect.objectContaining({ status: 'DRAFT', investeeName: 'Alpha Commodities', recordedByName: 'Tunde Person' })]);
      expect(tasks.openAlerts.items.map((item) => item.alert.severity)).toEqual(['HIGH', 'MEDIUM', 'MEDIUM']);
      expect(tasks.awaitingReview.nextCursor).toBeNull();
      expect(tasks.openAlerts.nextCursor).toBeNull();
    });

    it('pages through every open alert and report, HIGH first, with no gaps and no repeats', async () => {
      const { officer, reviewer, transactionId } = await setUp();
      const severities = [...Array(7).fill('HIGH'), ...Array(6).fill('MEDIUM')] as string[];
      await alertModel.insertMany(
        severities.map((severity) => ({ _transactionId: new Types.ObjectId(transactionId), riskType: 'MILESTONE_OVERDUE', _subjectId: new Types.ObjectId(), severity, status: 'OPEN', staffOnly: false, raisedDateTime: new Date() })),
      );
      for (let visit = 1; visit <= 4; visit += 1) await officer.post(`${url(transactionId)}/reports`).send({ visitDate: `2020-0${visit}-01T00:00:00.000Z` }).expect(201);

      type Page<T> = { items: T[]; nextCursor: string | null };
      const walk = async <T>(path: string) => {
        const items: T[] = [];
        let cursor: string | null = null;
        for (let guard = 0; guard < 20; guard += 1) {
          const page = (await reviewer.get(path).query({ limit: 5, ...(cursor ? { cursor } : {}) }).expect(200)).body as Page<T>;
          expect(page.items.length).toBeLessThanOrEqual(5);
          items.push(...page.items);
          cursor = page.nextCursor;
          if (!cursor) break;
        }
        return items;
      };
      const alerts = await walk<{ alert: { _id: string; severity: string } }>('/tasks/alerts');
      expect(alerts).toHaveLength(13);
      expect(new Set(alerts.map((item) => item.alert._id)).size).toBe(13);
      expect(alerts.map((item) => item.alert.severity)).toEqual(severities);
      const reports = await walk<{ _versionId: string }>('/tasks/reports');
      expect(reports).toHaveLength(4);
      expect(new Set(reports.map((item) => item._versionId)).size).toBe(4);
      const first = (await reviewer.get('/tasks').expect(200)).body as { counts: { openAlerts: number }; openAlerts: Page<unknown> };
      expect(first.counts.openAlerts).toBe(13);
      expect(first.openAlerts.items).toHaveLength(13);
      await reviewer.get('/tasks/alerts').query({ cursor: 'not-a-cursor' }).expect(400);
      await (await signedIn(EMAIL.investorA)).get('/tasks/alerts').expect(403);
    });

    it('is for Vouchline staff only', async () => {
      await withSchedule();
      expect((await (await signedIn(EMAIL.investorA)).get('/tasks')).status).toBe(403);
      expect((await (await signedIn(EMAIL.alpha)).get('/tasks')).status).toBe(403);
      expect((await t.webAgent().get('/tasks')).status).toBe(401);
    });
  });

  describe('R38: the daily check', () => {
    it('raises what time alone has made true, with no one doing anything', async () => {
      const { officer, owner, transactionId } = await setUp();
      // A date the schedule gets while it is still ahead is written straight to the database, as if time had since passed.
      await officer.post(`${url(transactionId)}/milestones`).send({ name: 'Procurement complete', kind: 'PROCUREMENT', dueDate: '2099-02-01T00:00:00.000Z' }).expect(201);
      expect(await alertsOf(owner, url(transactionId))).toEqual([]);
      await milestoneModel.updateMany({ _transactionId: new Types.ObjectId(transactionId) }, { $set: { dueDate: new Date('2020-02-01T00:00:00.000Z') } });
      const service = t.moduleRef.get(AlertsService);
      expect(await service.openTransactionIds()).toEqual([transactionId]);
      await service.evaluateById(transactionId);
      expect(kinds(await alertsOf(owner, url(transactionId)))).toEqual(['MILESTONE_OVERDUE']);
    });
  });
});
