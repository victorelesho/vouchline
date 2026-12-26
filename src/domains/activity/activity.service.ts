import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import type { ClientSession } from '../../database/transaction.service.js';
import type { ActivityAction } from '../../entities/domains/activity/activity-action.enum.js';
import {
  ActivityRecord,
  type ActivityRecordDocument,
} from '../../entities/domains/activity/activity-record.schema.js';
import { ClockService } from '../../time/clock.service.js';

export interface ActivityEntry {
  _userId: Types.ObjectId;
  _organizationId: Types.ObjectId;
  action: ActivityAction;
  _targetUserId?: Types.ObjectId;
  _targetOrganizationId?: Types.ObjectId;
  _targetTransactionId?: Types.ObjectId;
}

/**
 * Writes to the activity history (R42). It only ever adds records: there is no
 * method here to change or remove one.
 *
 * Pass the transaction session when the record belongs with a change, so the
 * change and its record are saved together or not at all.
 */
@Injectable()
export class ActivityService {
  constructor(
    @InjectModel(ActivityRecord.name) private readonly records: Model<ActivityRecordDocument>,
    private readonly clock: ClockService,
  ) {}

  async record(entry: ActivityEntry, session?: ClientSession): Promise<void> {
    await this.records.create([{ ...entry, occurredDateTime: this.clock.now() }], { session });
  }
}
