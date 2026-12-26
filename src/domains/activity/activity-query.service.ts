import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model, type QueryFilter } from 'mongoose';
import {
  ActivityRecord,
  type ActivityRecordDocument,
} from '../../entities/domains/activity/activity-record.schema.js';
import {
  Organization,
  type OrganizationDocument,
} from '../../entities/domains/organizations/organization.schema.js';
import { User, type UserDocument } from '../../entities/domains/users/user.schema.js';
import { paginateByCursor, readCursorLimit, type CursorPage } from '../../pagination/cursor.js';
import { businessDayWindow } from '../../time/business-day.js';
import type { ActivityQueryDto } from './dto/activity-query.dto.js';

const DEFAULT_ACTIVITY_PAGE_LIMIT = 50;

export interface PersonRef {
  _userId: string;
  firstName: string;
  middleName?: string;
  lastName: string;
}

export interface OrganizationRef {
  _organizationId: string;
  name: string;
}

export interface ActivityView {
  _id: string;
  action: string;
  occurredDateTime: Date;
  /** Who did it. */
  actor: PersonRef | null;
  organization: OrganizationRef | null;
  /** Who it was done to. `null` for a removed invitation (R52) or when it was not done to a person. */
  target: PersonRef | null;
  targetOrganization: OrganizationRef | null;
}

type ActivityLean = ActivityRecord & { _id: Types.ObjectId };

/**
 * Reads the activity history (R42). Names are looked up when the page is
 * read, with one query per kind for the whole page, so nothing is copied into
 * the history and nothing can go out of date.
 */
@Injectable()
export class ActivityQueryService {
  constructor(
    @InjectModel(ActivityRecord.name) private readonly records: Model<ActivityRecordDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Organization.name) private readonly organizations: Model<OrganizationDocument>,
  ) {}

  async list(query: ActivityQueryDto): Promise<CursorPage<ActivityView>> {
    const { limit, cursor } = readCursorLimit(query, DEFAULT_ACTIVITY_PAGE_LIMIT);
    // The day boundaries are worked out here, in the business timezone, never by the client.
    const from = query.fromDate ? businessDayWindow(new Date(query.fromDate)).start : undefined;
    const to = query.toDate ? businessDayWindow(new Date(query.toDate)).end : undefined;
    if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'INVALID_DATE_RANGE',
        message: 'fromDate must not be after toDate.',
      });
    }

    const conditions: QueryFilter<ActivityRecord>[] = [];
    if (query._userId) {
      const person = new Types.ObjectId(query._userId);
      conditions.push({ $or: [{ _userId: person }, { _targetUserId: person }] });
    }
    if (query._transactionId) conditions.push({ _targetTransactionId: new Types.ObjectId(query._transactionId) });
    if (query.action) conditions.push({ action: query.action });
    if (from || to) {
      conditions.push({
        occurredDateTime: { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) },
      });
    }

    const page = await paginateByCursor<ActivityRecordDocument, ActivityLean>(this.records, {
      filter: conditions.length > 0 ? { $and: conditions } : {},
      limit,
      cursor,
    });
    return { nextCursor: page.nextCursor, items: await this.toViews(page.items) };
  }

  private async toViews(records: ActivityLean[]): Promise<ActivityView[]> {
    const userIds = new Set<string>();
    const organizationIds = new Set<string>();
    for (const record of records) {
      userIds.add(record._userId.toHexString());
      organizationIds.add(record._organizationId.toHexString());
      if (record._targetUserId) userIds.add(record._targetUserId.toHexString());
      if (record._targetOrganizationId) organizationIds.add(record._targetOrganizationId.toHexString());
    }
    const [users, organizations] = await Promise.all([
      this.users
        .find({ _id: { $in: [...userIds].map((id) => new Types.ObjectId(id)) } })
        .select('firstName middleName lastName')
        .lean(),
      this.organizations
        .find({ _id: { $in: [...organizationIds].map((id) => new Types.ObjectId(id)) } })
        .select('name')
        .lean(),
    ]);
    const userById = new Map(users.map((user) => [user._id.toHexString(), user]));
    const organizationById = new Map(organizations.map((org) => [org._id.toHexString(), org]));

    const person = (id?: Types.ObjectId): PersonRef | null => {
      const user = id ? userById.get(id.toHexString()) : undefined;
      return user
        ? {
            _userId: user._id.toHexString(),
            firstName: user.firstName,
            ...(user.middleName ? { middleName: user.middleName } : {}),
            lastName: user.lastName,
          }
        : null;
    };
    const organization = (id?: Types.ObjectId): OrganizationRef | null => {
      const found = id ? organizationById.get(id.toHexString()) : undefined;
      return found ? { _organizationId: found._id.toHexString(), name: found.name } : null;
    };

    return records.map((record) => ({
      _id: record._id.toHexString(),
      action: record.action,
      occurredDateTime: record.occurredDateTime,
      actor: person(record._userId),
      organization: organization(record._organizationId),
      target: person(record._targetUserId),
      targetOrganization: organization(record._targetOrganizationId),
    }));
  }
}
