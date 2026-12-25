import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { PasswordHasher } from '../auth/password/password-hasher.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { TransactionService } from '../database/transaction.service.js';
import { OrganizationDomain } from '../entities/domains/organizations/organization-domain.enum.js';
import {
  Organization,
  type OrganizationDocument,
} from '../entities/domains/organizations/organization.schema.js';
import { Role, type RoleDocument } from '../entities/domains/roles/role.schema.js';
import { SEEDED_ROLES } from '../entities/domains/roles/seeded-roles.js';
import { UserStatus } from '../entities/domains/users/user-status.enum.js';
import { User, type UserDocument } from '../entities/domains/users/user.schema.js';

export const INTERNAL_ORGANIZATION_NAME = 'Vouchline';

export interface SeedResult {
  rolesCreated: number;
  organizationCreated: boolean;
  ownerCreated: boolean;
}

/**
 * Step one of seeding (README sec. 6): only the two staff roles, the Vouchline
 * organization and its owner. Sample data is a separate, later step.
 *
 * Running it again changes nothing: existing roles keep their documents (their
 * permissions are only corrected if the code's definition changed), and an
 * existing owner is left exactly as it is, including the password.
 * The owner is the only account not created by invitation (R49).
 */
@Injectable()
export class SeedService {
  constructor(
    @InjectModel(Role.name) private readonly roles: Model<RoleDocument>,
    @InjectModel(Organization.name)
    private readonly organizations: Model<OrganizationDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly transactions: TransactionService,
    private readonly passwords: PasswordHasher,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async run(): Promise<SeedResult> {
    const ownerEmail = this.config.get('OWNER_EMAIL', { infer: true }).toLowerCase();
    // Hashing is slow and not retry-sensitive, so it happens before the transaction.
    const ownerExists = await this.users.exists({ email: ownerEmail });
    const passwordHash = ownerExists
      ? undefined
      : await this.passwords.hash(this.config.get('OWNER_PASSWORD', { infer: true }));

    return this.transactions.runTransaction(async (session) => {
      let rolesCreated = 0;
      for (const role of SEEDED_ROLES) {
        const existing = await this.roles.findOne({ code: role.code }).session(session);
        if (!existing) {
          await this.roles.create([role], { session });
          rolesCreated += 1;
        } else if (
          [...existing.permissions].sort().join() !== [...role.permissions].sort().join()
        ) {
          existing.permissions = [...role.permissions];
          await existing.save({ session });
        }
      }

      let organization = await this.organizations
        .findOne({ domain: OrganizationDomain.Internal })
        .session(session);
      const organizationCreated = !organization;
      if (!organization) {
        [organization] = await this.organizations.create(
          [{ name: INTERNAL_ORGANIZATION_NAME, domain: OrganizationDomain.Internal }],
          { session },
        );
      }

      let ownerCreated = false;
      const owner = await this.users.findOne({ email: ownerEmail }).session(session);
      if (!owner) {
        if (!passwordHash) {
          // The owner disappeared after the check above; never create one without a password.
          throw new Error('Seed aborted: owner state changed during seeding. Run it again.');
        }
        await this.users.create(
          [
            {
              firstName: this.config.get('OWNER_FIRST_NAME', { infer: true }),
              lastName: this.config.get('OWNER_LAST_NAME', { infer: true }),
              email: ownerEmail,
              phoneNumber: this.config.get('OWNER_PHONE_NUMBER', { infer: true }),
              _organizationId: organization._id,
              isOwner: true,
              status: UserStatus.Active,
              passwordHash,
            },
          ],
          { session },
        );
        ownerCreated = true;
      }

      return { rolesCreated, organizationCreated, ownerCreated };
    });
  }
}
