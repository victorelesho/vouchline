import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OrganizationDomain } from './domains/organizations/organization-domain.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from './domains/organizations/organization.schema.js';
import { RoleCode } from './domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from './domains/roles/role.schema.js';
import { UserStatus } from './domains/users/user-status.enum.js';
import { User, type UserDocument } from './domains/users/user.schema.js';
import { EntitiesModule } from './entities.module.js';

describe('entity schemas', () => {
  let replSet: MongoMemoryReplSet;
  let organizations: Model<OrganizationDocument>;
  let roles: Model<RoleDocument>;
  let users: Model<UserDocument>;

  const newUser = (overrides: Partial<User> = {}): Partial<User> => ({
    firstName: 'Test',
    lastName: 'Person',
    email: `person-${new Types.ObjectId().toHexString()}@example.test`,
    phoneNumber: '0000000000',
    _organizationId: new Types.ObjectId(),
    ...overrides,
  });

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    const moduleRef = await Test.createTestingModule({
      imports: [MongooseModule.forRoot(replSet.getUri()), EntitiesModule],
    }).compile();
    organizations = moduleRef.get(getModelToken(Organization.name));
    roles = moduleRef.get(getModelToken(Role.name));
    users = moduleRef.get(getModelToken(User.name));
    // Indexes are built in the background; wait so uniqueness is enforced.
    await Promise.all([organizations.init(), roles.init(), users.init()]);
  }, 120_000);

  afterAll(async () => {
    await organizations.db.close();
    await replSet.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      organizations.deleteMany({}),
      roles.deleteMany({}),
      users.deleteMany({}),
    ]);
  });

  it('an organization keeps the domain it was created with', async () => {
    const org = await organizations.create({
      name: 'Alpha Commodities',
      domain: OrganizationDomain.Investee,
    });
    org.domain = OrganizationDomain.Investor;
    await org.save();
    const reloaded = await organizations.findById(org._id);
    expect(reloaded?.domain).toBe(OrganizationDomain.Investee);
  });

  it('organization names are unique regardless of case', async () => {
    await organizations.create({ name: 'Horizon Trading', domain: OrganizationDomain.Investee });
    await expect(
      organizations.create({ name: 'horizon trading', domain: OrganizationDomain.Investor }),
    ).rejects.toThrow(/duplicate key/i);
  });

  it('R56: each organization has exactly one owner account, and any number of other users', async () => {
    const _organizationId = new Types.ObjectId();
    await users.create(newUser({ _organizationId, isOwner: true }));
    await expect(
      users.create(newUser({ _organizationId, isOwner: true })),
    ).rejects.toThrow(/duplicate key/i);
    await users.create(newUser({ _organizationId, isOwner: false }));
    await users.create(newUser({ _organizationId, isOwner: false }));
    // Another organization has its own owner.
    await users.create(newUser({ isOwner: true }));
  });

  it('R43: an email is unique regardless of case', async () => {
    await users.create(newUser({ email: 'Amaka.Obi@Example.test' }));
    await expect(
      users.create(newUser({ email: 'amaka.obi@example.test' })),
    ).rejects.toThrow(/duplicate key/i);
    expect((await users.findOne({}))?.email).toBe('amaka.obi@example.test');
  });

  it('R51: a new user is INVITED until they set a password', async () => {
    const user = await users.create(newUser());
    expect(user.status).toBe(UserStatus.Invited);
  });

  it('a user keeps the organization and owner flag they were created with', async () => {
    const created = await users.create(newUser({ isOwner: true }));
    const originalOrganization = created._organizationId;
    created._organizationId = new Types.ObjectId();
    created.isOwner = false;
    await created.save();
    const reloaded = await users.findById(created._id);
    expect(reloaded?._organizationId.equals(originalOrganization)).toBe(true);
    expect(reloaded?.isOwner).toBe(true);
  });

  it('the password hash is never returned unless it is asked for', async () => {
    await users.create(newUser({ email: 'hash@example.test', passwordHash: '$argon2id$x' }));
    expect((await users.findOne({ email: 'hash@example.test' }))?.passwordHash).toBeUndefined();
    const withHash = await users.findOne({ email: 'hash@example.test' }).select('+passwordHash');
    expect(withHash?.passwordHash).toBe('$argon2id$x');
  });

  it('a role holding a permission outside its domain is rejected', async () => {
    await expect(
      roles.create({
        code: RoleCode.Reviewer,
        name: 'Reviewer',
        domain: OrganizationDomain.Investor,
        permissions: ['report.review'],
      }),
    ).rejects.toThrow(/permissions that apply to its domain/);
    await expect(
      roles.create({
        code: RoleCode.Reviewer,
        name: 'Reviewer',
        domain: OrganizationDomain.Internal,
        permissions: ['made.up'],
      }),
    ).rejects.toThrow(/permissions that apply to its domain/);
  });

  it('a role with matching permissions is accepted, and its code is unique', async () => {
    await roles.create({
      code: RoleCode.Reviewer,
      name: 'Reviewer',
      domain: OrganizationDomain.Internal,
      permissions: ['report.review'],
    });
    await expect(
      roles.create({
        code: RoleCode.Reviewer,
        name: 'Second',
        domain: OrganizationDomain.Internal,
        permissions: [],
      }),
    ).rejects.toThrow(/duplicate key/i);
  });
});
