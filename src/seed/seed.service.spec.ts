import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../auth/password/password-hasher.js';
import { PasswordModule } from '../auth/password/password.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { OrganizationDomain } from '../entities/domains/organizations/organization-domain.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../entities/domains/organizations/organization.schema.js';
import { RoleCode } from '../entities/domains/roles/role-code.enum.js';
import { Role, type RoleDocument } from '../entities/domains/roles/role.schema.js';
import { UserStatus } from '../entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../entities/domains/users/user.schema.js';
import { EntitiesModule } from '../entities/entities.module.js';
import { SeedService } from './seed.service.js';

const OWNER = {
  OWNER_EMAIL: 'Owner@Example.test',
  OWNER_PASSWORD: 'a-long-owner-password',
  OWNER_FIRST_NAME: 'Test',
  OWNER_LAST_NAME: 'Owner',
  OWNER_PHONE_NUMBER: '0000000000',
};

describe('SeedService (README sec. 6 and 7)', () => {
  let replSet: MongoMemoryReplSet;
  let seed: SeedService;
  let hasher: PasswordHasher;
  let roles: Model<RoleDocument>;
  let organizations: Model<OrganizationDocument>;
  let users: Model<UserDocument>;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    // A stand-in config service: the database URI of the in-memory replica set
    // plus the owner values, so no real environment is read.
    const configStub = {
      get: (key: string) =>
        key === 'MONGODB_URI'
          ? replSet.getUri()
          : (OWNER as Record<string, string>)[key],
    };
    @Global()
    @Module({
      providers: [{ provide: ConfigService, useValue: configStub }],
      exports: [ConfigService],
    })
    class TestConfigModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [TestConfigModule, DatabaseModule, EntitiesModule, PasswordModule],
      providers: [SeedService],
    }).compile();
    seed = moduleRef.get(SeedService);
    hasher = moduleRef.get(PasswordHasher);
    roles = moduleRef.get(getModelToken(Role.name));
    organizations = moduleRef.get(getModelToken(Organization.name));
    users = moduleRef.get(getModelToken(User.name));
    await Promise.all([roles.init(), organizations.init(), users.init()]);
  }, 120_000);

  afterAll(async () => {
    await users.db.close();
    await replSet.stop();
  });

  it('creates only the two staff roles, the Vouchline organization and the owner', async () => {
    const result = await seed.run();
    expect(result).toEqual({
      rolesCreated: 2,
      organizationCreated: true,
      ownerCreated: true,
    });
    expect((await roles.find()).map((r) => r.code).sort()).toEqual([
      'MONITORING_OFFICER',
      'REVIEWER',
    ]);
    const orgs = await organizations.find();
    expect(orgs).toHaveLength(1);
    expect(orgs[0].domain).toBe(OrganizationDomain.Internal);
    expect(await users.countDocuments()).toBe(1);
  });

  it('R49: the owner is the one account created without an invitation, active, with a hashed password', async () => {
    const owner = await users
      .findOne({ email: 'owner@example.test' })
      .select('+passwordHash');
    expect(owner).toBeTruthy();
    expect(owner!.isOwner).toBe(true);
    expect(owner!.status).toBe(UserStatus.Active);
    expect(owner!.passwordHash).not.toContain(OWNER.OWNER_PASSWORD);
    expect(await hasher.verify(OWNER.OWNER_PASSWORD, owner!.passwordHash!)).toBe(true);
    const org = await organizations.findOne();
    expect(owner!._organizationId.equals(org!._id)).toBe(true);
    expect(owner!._roleId).toBeUndefined();
  });

  it('running it twice changes nothing', async () => {
    const before = {
      roles: await roles.find().lean(),
      orgs: await organizations.find().lean(),
      users: await users.find().select('+passwordHash').lean(),
    };

    const again = await seed.run();

    expect(again).toEqual({
      rolesCreated: 0,
      organizationCreated: false,
      ownerCreated: false,
    });
    expect(await roles.find().lean()).toEqual(before.roles);
    expect(await organizations.find().lean()).toEqual(before.orgs);
    expect(await users.find().select('+passwordHash').lean()).toEqual(before.users);
  });

  it('an existing owner keeps their password even if the environment value changes', async () => {
    const before = await users.findOne().select('+passwordHash');
    OWNER.OWNER_PASSWORD = 'a-different-owner-password';
    try {
      await seed.run();
    } finally {
      OWNER.OWNER_PASSWORD = 'a-long-owner-password';
    }
    const after = await users.findOne().select('+passwordHash');
    expect(after!.passwordHash).toBe(before!.passwordHash);
  });

  it('corrects a role whose permissions drifted from the code definition', async () => {
    await roles.updateOne({ code: RoleCode.Reviewer }, { permissions: [] });
    await seed.run();
    const reviewer = await roles.findOne({ code: RoleCode.Reviewer });
    expect([...reviewer!.permissions].sort()).toEqual([
      'alert.resolve',
      'repayment.manage',
      'report.review',
    ]);
  });
});
