import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Organization,
  OrganizationSchema,
} from './domains/organizations/organization.schema.js';
import { Role, RoleSchema } from './domains/roles/role.schema.js';
import { User, UserSchema } from './domains/users/user.schema.js';
import { OneTimeCode, OneTimeCodeSchema } from './otp/one-time-code.schema.js';
import {
  ActivityRecord,
  ActivityRecordSchema,
} from './domains/activity/activity-record.schema.js';

const SCHEMAS = MongooseModule.forFeature([
  { name: Organization.name, schema: OrganizationSchema },
  { name: Role.name, schema: RoleSchema },
  { name: User.name, schema: UserSchema },
  { name: OneTimeCode.name, schema: OneTimeCodeSchema },
  { name: ActivityRecord.name, schema: ActivityRecordSchema },
]);

/** Registers and exports the schemas of all entities. */
@Module({ imports: [SCHEMAS], exports: [SCHEMAS] })
export class EntitiesModule {}
