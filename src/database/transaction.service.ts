import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession } from 'mongodb';
import type { Connection } from 'mongoose';

export type { ClientSession };

/**
 * The only way to open a database transaction (backend.md 6.8).
 *
 * The callback can run more than once on transient errors, so everything
 * inside must be retry-safe: no emails, vendor calls, uploads or queue
 * publishes. Pass the session to every operation, and await them one at a time.
 */
@Injectable()
export class TransactionService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async runTransaction<T>(
    operation: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.connection.startSession();
    try {
      // The driver's typings disagree on what withTransaction returns, so the
      // result is captured here. A re-run overwrites it with the committed run's.
      let result!: T;
      await session.withTransaction(
        async () => {
          result = await operation(session);
        },
        {
          readPreference: 'primary',
          readConcern: { level: 'local' },
          writeConcern: { w: 'majority' },
        },
      );
      return result;
    } finally {
      await session.endSession();
    }
  }
}
