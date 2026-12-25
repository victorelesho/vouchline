import { Injectable } from '@nestjs/common';
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const argon2Async = promisify(argon2);

/**
 * Argon2id parameters: OWASP's minimum recommendation (19 MiB, 2 passes, 1 lane).
 * They are written into every hash, so changing them later never breaks
 * existing hashes.
 */
const MEMORY_KIB = 19456;
const PASSES = 2;
const PARALLELISM = 1;
const TAG_LENGTH = 32;
const SALT_LENGTH = 16;

/** R49: passwords are at least 12 characters. */
export const MIN_PASSWORD_LENGTH = 12;
/** Upper bound so a huge input cannot be used to tie up the hashing threads. */
export const MAX_PASSWORD_LENGTH = 128;

interface ParsedHash {
  memory: number;
  passes: number;
  parallelism: number;
  salt: Buffer;
  hash: Buffer;
}

/**
 * Password hashing with Argon2id from Node's built-in `crypto` (Node 24.7+),
 * stored as a PHC-format string: `$argon2id$v=19$m=..,t=..,p=..$salt$hash`.
 * Passwords are never logged and hashes are compared in constant time.
 */
@Injectable()
export class PasswordHasher {
  /** A real hash of a random password, used to equalize timing for unknown accounts. */
  private dummyHash?: Promise<string>;

  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_LENGTH);
    const tag = await this.derive(password, salt, {
      memory: MEMORY_KIB,
      passes: PASSES,
      parallelism: PARALLELISM,
    });
    return [
      '',
      'argon2id',
      'v=19',
      `m=${MEMORY_KIB},t=${PASSES},p=${PARALLELISM}`,
      salt.toString('base64url'),
      tag.toString('base64url'),
    ].join('$');
  }

  /** True only if `password` matches `stored`. A malformed hash never matches. */
  async verify(password: string, stored: string): Promise<boolean> {
    const parsed = this.parse(stored);
    if (!parsed) return false;
    const tag = await this.derive(password, parsed.salt, parsed);
    return tag.length === parsed.hash.length && timingSafeEqual(tag, parsed.hash);
  }

  /**
   * Does the same work as a real check and always returns false. Call it when
   * the account does not exist, so response time does not reveal that.
   */
  async verifyAgainstNothing(password: string): Promise<false> {
    this.dummyHash ??= this.hash(randomBytes(24).toString('base64url'));
    await this.verify(password, await this.dummyHash);
    return false;
  }

  private derive(
    password: string,
    salt: Buffer,
    cost: { memory: number; passes: number; parallelism: number },
  ): Promise<Buffer> {
    return argon2Async('argon2id', {
      message: password,
      nonce: salt,
      parallelism: cost.parallelism,
      tagLength: TAG_LENGTH,
      memory: cost.memory,
      passes: cost.passes,
    }) as Promise<Buffer>;
  }

  private parse(stored: string): ParsedHash | undefined {
    const parts = stored.split('$');
    // ['', 'argon2id', 'v=19', 'm=..,t=..,p=..', salt, hash]
    if (parts.length !== 6 || parts[0] !== '' || parts[1] !== 'argon2id') return undefined;
    if (parts[2] !== 'v=19') return undefined;
    const cost = /^m=(\d+),t=(\d+),p=(\d+)$/.exec(parts[3]);
    if (!cost) return undefined;
    const salt = Buffer.from(parts[4], 'base64url');
    const hash = Buffer.from(parts[5], 'base64url');
    if (salt.length < 8 || hash.length < 4) return undefined;
    return {
      memory: Number(cost[1]),
      passes: Number(cost[2]),
      parallelism: Number(cost[3]),
      salt,
      hash,
    };
  }
}
