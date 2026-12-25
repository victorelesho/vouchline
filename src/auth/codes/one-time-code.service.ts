import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, Types } from 'mongoose';
import { TransactionService, type ClientSession } from '../../database/transaction.service.js';
import { OneTimeCodePurpose } from '../../entities/otp/one-time-code-purpose.enum.js';
import {
  OneTimeCode,
  type OneTimeCodeDocument,
} from '../../entities/otp/one-time-code.schema.js';
import { ClockService } from '../../time/clock.service.js';
import { PasswordHasher } from '../password/password-hasher.js';
import { generateCode, normalizeCode } from './code-generator.js';
import { CODE_LIFETIME_MS, MAX_CODE_ATTEMPTS } from './one-time-code.constants.js';

export interface IssuedCode {
  /** The code to put in the email. It exists nowhere else and is never returned by the API. */
  code: string;
  expiresDateTime: Date;
}

/** Proof that a correct code was presented. Use it once, inside a transaction. */
export interface CodeClaim {
  _codeId: Types.ObjectId;
}

const DUPLICATE_KEY = 11000;

/** True when the duplicate-key error came from the one-live-code-per-user index. */
function isLiveCodeClash(error: unknown): boolean {
  const failure = error as { code?: number; keyPattern?: Record<string, unknown> };
  return failure.code === DUPLICATE_KEY && failure.keyPattern?.['purpose'] !== undefined;
}
const ISSUE_ATTEMPTS = 3;

/**
 * One-time codes for invitations and password resets (R43 to R45, R52).
 *
 * - Codes are stored only as Argon2id hashes.
 * - A user has one live code per purpose; issuing a new one cancels the old.
 * - A guess is counted *before* it is checked, in one atomic update, so
 *   guesses made in parallel cannot exceed the attempt limit.
 * - A code is spent in the same transaction that uses it, with a conditional
 *   update, so two requests cannot both use one code.
 */
@Injectable()
export class OneTimeCodeService {
  constructor(
    @InjectModel(OneTimeCode.name) private readonly codes: Model<OneTimeCodeDocument>,
    private readonly passwords: PasswordHasher,
    private readonly clock: ClockService,
    private readonly transactions: TransactionService,
  ) {}

  /**
   * Creates a new code for the user, cancelling any live one of the same purpose.
   *
   * `alsoInTransaction` runs inside the same transaction, so the code and the
   * work that needs it are saved together or not at all (for example creating
   * the invited user). It can be run again if the transaction is retried.
   */
  async issue(
    userId: Types.ObjectId,
    purpose: OneTimeCodePurpose,
    alsoInTransaction?: (session: ClientSession) => Promise<void>,
  ): Promise<IssuedCode> {
    const code = generateCode(purpose);
    // Hashing is slow and has no side effects, so it happens outside the transaction.
    const codeHash = await this.passwords.hash(code);

    for (let attempt = 1; ; attempt += 1) {
      try {
        const now = this.clock.now();
        const expiresDateTime = new Date(now.getTime() + CODE_LIFETIME_MS[purpose]);
        await this.transactions.runTransaction(async (session) => {
          await this.cancelLive(userId, purpose, now, session);
          await this.codes.create(
            [{ _userId: userId, purpose, codeHash, expiresDateTime, attemptCount: 0, isActive: true }],
            { session },
          );
          await alsoInTransaction?.(session);
        });
        return { code, expiresDateTime };
      } catch (error) {
        // Two requests issued at once: the database kept only one live code. Try
        // again. Only the code's own index counts; a clash on anything else (such
        // as an email already in use) is a real error for the caller.
        const raced = isLiveCodeClash(error);
        if (!raced || attempt >= ISSUE_ATTEMPTS) throw error;
      }
    }
  }

  /**
   * Checks a submitted code. Every call that finds a live code counts as one
   * attempt, right or wrong. Returns a claim when the code is right, otherwise
   * `null`, and the two cases take about the same time.
   */
  async claim(
    userId: Types.ObjectId,
    purpose: OneTimeCodePurpose,
    submitted: unknown,
  ): Promise<CodeClaim | null> {
    const reserved = await this.codes
      .findOneAndUpdate(
        {
          _userId: userId,
          purpose,
          isActive: true,
          expiresDateTime: { $gt: this.clock.now() },
          attemptCount: { $lt: MAX_CODE_ATTEMPTS },
        },
        { $inc: { attemptCount: 1 } },
        { returnDocument: 'after' },
      )
      .select('+codeHash');

    if (!reserved) {
      await this.spendTime(submitted);
      return null;
    }
    const normalized = typeof submitted === 'string' ? normalizeCode(submitted) : '';
    const matches = normalized.length > 0 && (await this.passwords.verify(normalized, reserved.codeHash));
    return matches ? { _codeId: reserved._id } : null;
  }

  /**
   * Uses up a claimed code. Returns false if it was already used or cancelled
   * in the meantime (for example by a second request), in which case the
   * caller must abort its transaction.
   */
  async consume(claim: CodeClaim, session: ClientSession): Promise<boolean> {
    const result = await this.codes.updateOne(
      { _id: claim._codeId, isActive: true },
      { isActive: false, consumedDateTime: this.clock.now() },
      { session },
    );
    return result.modifiedCount === 1;
  }

  /** Removes every code of a user, for when the never-accepted user is removed (R52). */
  async deleteAllFor(userId: Types.ObjectId, session: ClientSession): Promise<void> {
    await this.codes.deleteMany({ _userId: userId }, { session });
  }

  /** Cancels the user's live code for a purpose (R52: the owner cancels an invitation). */
  async cancelActive(
    userId: Types.ObjectId,
    purpose: OneTimeCodePurpose,
    session?: ClientSession,
  ): Promise<void> {
    await this.cancelLive(userId, purpose, this.clock.now(), session);
  }

  /** Does the work of a real check, so "no such code" is not faster than "wrong code". */
  async spendTime(submitted: unknown): Promise<void> {
    await this.passwords.verifyAgainstNothing(typeof submitted === 'string' ? submitted : '');
  }

  private async cancelLive(
    userId: Types.ObjectId,
    purpose: OneTimeCodePurpose,
    now: Date,
    session?: ClientSession,
  ): Promise<void> {
    await this.codes.updateMany(
      { _userId: userId, purpose, isActive: true },
      { isActive: false, cancelledDateTime: now },
      { session },
    );
  }
}
