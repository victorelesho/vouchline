import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TransactionService } from './transaction.service.js';

describe('TransactionService (backend.md 6.8)', () => {
  let replSet: MongoMemoryReplSet;
  let connection: Connection;
  let service: TransactionService;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    const moduleRef = await Test.createTestingModule({
      imports: [MongooseModule.forRoot(replSet.getUri())],
      providers: [TransactionService],
    }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    service = moduleRef.get(TransactionService);
  }, 120_000);

  afterAll(async () => {
    await connection?.close();
    await replSet?.stop();
  });

  beforeEach(async () => {
    await connection.collection('ledger').deleteMany({});
  });

  it('returns the callback result and commits every write', async () => {
    const result = await service.runTransaction(async (session) => {
      await connection.collection('ledger').insertOne({ n: 1 }, { session });
      await connection.collection('ledger').insertOne({ n: 2 }, { session });
      return 'done';
    });
    expect(result).toBe('done');
    expect(await connection.collection('ledger').countDocuments()).toBe(2);
  });

  it('rolls back every write when the callback throws, leaving no partial writes', async () => {
    await expect(
      service.runTransaction(async (session) => {
        await connection.collection('ledger').insertOne({ n: 1 }, { session });
        throw new Error('fails after the first write');
      }),
    ).rejects.toThrow('fails after the first write');
    expect(await connection.collection('ledger').countDocuments()).toBe(0);
  });

  it('an operation without the session runs outside the transaction (why the session must be passed)', async () => {
    await expect(
      service.runTransaction(async () => {
        await connection.collection('ledger').insertOne({ n: 1 });
        throw new Error('rolled back, but the write above stays');
      }),
    ).rejects.toThrow();
    expect(await connection.collection('ledger').countDocuments()).toBe(1);
  });

  it('ends the session even when the callback fails', async () => {
    let endSessionCalls = 0;
    const realStart = connection.startSession.bind(connection);
    connection.startSession = (async (
      ...args: Parameters<Connection['startSession']>
    ) => {
      const session = await realStart(...args);
      const realEnd = session.endSession.bind(session);
      session.endSession = (async (
        ...endArgs: Parameters<typeof realEnd>
      ) => {
        endSessionCalls += 1;
        return realEnd(...endArgs);
      }) as typeof session.endSession;
      return session;
    }) as Connection['startSession'];
    try {
      await expect(
        service.runTransaction(async () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(endSessionCalls).toBe(1);
    } finally {
      connection.startSession = realStart as Connection['startSession'];
    }
  });
});
