import { getModelToken } from '@nestjs/mongoose';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TransactionService } from '../../database/transaction.service.js';
import { DatabaseModule } from '../../database/database.module.js';
import { OneTimeCodePurpose } from '../../entities/otp/one-time-code-purpose.enum.js';
import {
  OneTimeCode,
  type OneTimeCodeDocument,
} from '../../entities/otp/one-time-code.schema.js';
import { EntitiesModule } from '../../entities/entities.module.js';
import { ClockService } from '../../time/clock.service.js';
import { TestClock } from '../../../test/helpers/test-clock.js';
import { PasswordHasher } from '../password/password-hasher.js';
import { generateCode, normalizeCode } from './code-generator.js';
import {
  INVITATION_CODE_LIFETIME_HOURS,
  MAX_CODE_ATTEMPTS,
  PASSWORD_RESET_CODE_LIFETIME_MINUTES,
} from './one-time-code.constants.js';
import { OneTimeCodeService } from './one-time-code.service.js';

const { Invitation, PasswordReset } = OneTimeCodePurpose;

describe('OneTimeCodeService (R43 to R45, R52)', () => {
  let replSet: MongoMemoryReplSet;
  let service: OneTimeCodeService;
  let transactions: TransactionService;
  let codes: Model<OneTimeCodeDocument>;
  const clock = new TestClock();

  /** Claims a code and, if it is right, spends it, the way a real flow does. */
  async function redeem(userId: Types.ObjectId, purpose: OneTimeCodePurpose, submitted: unknown) {
    const claim = await service.claim(userId, purpose, submitted);
    if (!claim) return false;
    return transactions.runTransaction((session) => service.consume(claim, session));
  }

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    @Global()
    @Module({
      providers: [
        {
          provide: ConfigService,
          useValue: { get: (key: string) => (key === 'MONGODB_URI' ? replSet.getUri() : undefined) },
        },
        { provide: ClockService, useValue: clock },
      ],
      exports: [ConfigService, ClockService],
    })
    class TestSupportModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [TestSupportModule, DatabaseModule, EntitiesModule],
      providers: [OneTimeCodeService, PasswordHasher],
    }).compile();
    service = moduleRef.get(OneTimeCodeService);
    transactions = moduleRef.get(TransactionService);
    codes = moduleRef.get(getModelToken(OneTimeCode.name));
    await codes.init();
  }, 120_000);

  afterAll(async () => {
    await codes.db.close();
    await replSet.stop();
  });

  beforeEach(async () => {
    await codes.deleteMany({});
  });

  describe('the codes themselves', () => {
    it('an invitation code is 10 characters without look-alikes, and a reset code is 8 digits', () => {
      for (let i = 0; i < 200; i += 1) {
        expect(generateCode(Invitation)).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/);
        expect(generateCode(PasswordReset)).toMatch(/^\d{8}$/);
      }
    });

    it('codes are not repeated', () => {
      const seen = new Set(Array.from({ length: 500 }, () => generateCode(Invitation)));
      expect(seen.size).toBe(500);
    });

    it('a code typed in any case, with spaces or a hyphen, is the same code', () => {
      expect(normalizeCode(' k7mq2-9xwpd ')).toBe('K7MQ29XWPD');
    });

    it('only a hash of the code is stored', async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, Invitation);
      const stored = await codes.findOne({ _userId: userId }).select('+codeHash').lean();
      expect(stored!.codeHash).toMatch(/^\$argon2id\$/);
      expect(JSON.stringify(stored)).not.toContain(code);
    });
  });

  describe('using a code', () => {
    it('R52: an invitation code works once', async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, Invitation);
      expect(await redeem(userId, Invitation, code)).toBe(true);
      expect(await redeem(userId, Invitation, code)).toBe(false);
    });

    it('R45: a password reset code works once', async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, PasswordReset);
      expect(await redeem(userId, PasswordReset, code)).toBe(true);
      expect(await redeem(userId, PasswordReset, code)).toBe(false);
    });

    it('a code typed with different case and a hyphen still works', async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, Invitation);
      const typed = `${code.slice(0, 5)}-${code.slice(5)}`.toLowerCase();
      expect(await redeem(userId, Invitation, typed)).toBe(true);
    });

    it('a code works only for its own purpose, and only for its own user', async () => {
      const userId = new Types.ObjectId();
      const stranger = new Types.ObjectId();
      const { code } = await service.issue(userId, PasswordReset);
      expect(await redeem(userId, Invitation, code)).toBe(false);
      expect(await redeem(stranger, PasswordReset, code)).toBe(false);
      expect(await redeem(userId, PasswordReset, code)).toBe(true);
    });

    it('anything that is not text is a wrong code, never an error', async () => {
      const userId = new Types.ObjectId();
      await service.issue(userId, Invitation);
      for (const bad of [undefined, null, 12345, { $ne: null }, ['x'], '']) {
        expect(await redeem(userId, Invitation, bad)).toBe(false);
      }
    });
  });

  describe('expiry', () => {
    it(`R52: an invitation code lasts ${INVITATION_CODE_LIFETIME_HOURS} hours`, async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, Invitation);
      clock.advanceSeconds(INVITATION_CODE_LIFETIME_HOURS * 3600 - 60);
      expect(await service.claim(userId, Invitation, code)).not.toBeNull();

      const second = await service.issue(userId, Invitation);
      clock.advanceSeconds(INVITATION_CODE_LIFETIME_HOURS * 3600 + 1);
      expect(await redeem(userId, Invitation, second.code)).toBe(false);
    });

    it(`R45: a password reset code lasts ${PASSWORD_RESET_CODE_LIFETIME_MINUTES} minutes`, async () => {
      const userId = new Types.ObjectId();
      const lifetimeMs = PASSWORD_RESET_CODE_LIFETIME_MINUTES * 60_000;
      const before = clock.now().getTime();
      const { code, expiresDateTime } = await service.issue(userId, PasswordReset);
      const after = clock.now().getTime();
      // The clock keeps moving while the code is hashed, so check the bounds.
      expect(expiresDateTime.getTime()).toBeGreaterThanOrEqual(before + lifetimeMs);
      expect(expiresDateTime.getTime()).toBeLessThanOrEqual(after + lifetimeMs);
      clock.advanceSeconds(PASSWORD_RESET_CODE_LIFETIME_MINUTES * 60 - 30);
      expect(await redeem(userId, PasswordReset, code)).toBe(true);

      const late = await service.issue(userId, PasswordReset);
      clock.advanceSeconds(PASSWORD_RESET_CODE_LIFETIME_MINUTES * 60 + 1);
      expect(await redeem(userId, PasswordReset, late.code)).toBe(false);
    });
  });

  describe('attempts', () => {
    it(`R45, R52: ${MAX_CODE_ATTEMPTS} attempts are allowed, so the last one can still be right`, async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, PasswordReset);
      for (let i = 0; i < MAX_CODE_ATTEMPTS - 1; i += 1) {
        expect(await redeem(userId, PasswordReset, '00000000')).toBe(false);
      }
      expect(await redeem(userId, PasswordReset, code)).toBe(true);
    });

    it('R45, R52: after 5 wrong attempts even the correct code is refused', async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, PasswordReset);
      for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) {
        expect(await redeem(userId, PasswordReset, '00000000')).toBe(false);
      }
      expect(await redeem(userId, PasswordReset, code)).toBe(false);
      const stored = await codes.findOne({ _userId: userId });
      expect(stored!.attemptCount).toBe(MAX_CODE_ATTEMPTS);
    });

    it('guesses made at the same time still cannot exceed the limit', async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, PasswordReset);
      const claims = await Promise.all(
        Array.from({ length: 25 }, () => service.claim(userId, PasswordReset, '00000000')),
      );
      expect(claims.every((claim) => claim === null)).toBe(true);
      const stored = await codes.findOne({ _userId: userId });
      expect(stored!.attemptCount).toBe(MAX_CODE_ATTEMPTS);
      expect(await redeem(userId, PasswordReset, code)).toBe(false);
    });

    it('a wrong guess on one user never uses up another user\'s attempts', async () => {
      const alice = new Types.ObjectId();
      const bob = new Types.ObjectId();
      const aliceCode = await service.issue(alice, PasswordReset);
      await service.issue(bob, PasswordReset);
      for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) await redeem(bob, PasswordReset, '00000000');
      expect(await redeem(alice, PasswordReset, aliceCode.code)).toBe(true);
    });
  });

  describe('replacing and cancelling', () => {
    it('R45, R52: a new code cancels the previous one', async () => {
      const userId = new Types.ObjectId();
      const first = await service.issue(userId, Invitation);
      const second = await service.issue(userId, Invitation);
      expect(await redeem(userId, Invitation, first.code)).toBe(false);
      expect(await redeem(userId, Invitation, second.code)).toBe(true);
      expect(await codes.countDocuments({ _userId: userId, isActive: true })).toBe(0);
    });

    it('issuing for one purpose leaves the other purpose alone', async () => {
      const userId = new Types.ObjectId();
      const reset = await service.issue(userId, PasswordReset);
      await service.issue(userId, Invitation);
      expect(await redeem(userId, PasswordReset, reset.code)).toBe(true);
    });

    it('R52: cancelling an invitation makes its code useless', async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, Invitation);
      await service.cancelActive(userId, Invitation);
      expect(await redeem(userId, Invitation, code)).toBe(false);
    });

    it('requests made at the same time still leave exactly one live code', async () => {
      const userId = new Types.ObjectId();
      await Promise.all(Array.from({ length: 6 }, () => service.issue(userId, PasswordReset)));
      expect(await codes.countDocuments({ _userId: userId, purpose: PasswordReset, isActive: true })).toBe(1);
    });
  });

  describe('using a code twice at once', () => {
    it('two requests with the same correct code: only one can spend it', async () => {
      const userId = new Types.ObjectId();
      const { code } = await service.issue(userId, PasswordReset);

      const outcomes = await Promise.all([
        redeem(userId, PasswordReset, code),
        redeem(userId, PasswordReset, code),
      ]);

      expect(outcomes.filter(Boolean)).toHaveLength(1);
    });
  });
});
