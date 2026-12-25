import { describe, expect, it } from 'vitest';
import { PasswordHasher } from './password-hasher.js';

describe('PasswordHasher (R49, backend.md 6.3)', () => {
  const hasher = new PasswordHasher();

  it('stores an Argon2id PHC string and never the password', async () => {
    const hash = await hasher.hash('correct horse battery');
    expect(hash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(hash).not.toContain('correct horse battery');
  });

  it('accepts the right password and rejects a wrong one', async () => {
    const hash = await hasher.hash('correct horse battery');
    expect(await hasher.verify('correct horse battery', hash)).toBe(true);
    expect(await hasher.verify('correct horse batterz', hash)).toBe(false);
    expect(await hasher.verify('', hash)).toBe(false);
  });

  it('gives a different hash each time (random salt) that both verify', async () => {
    const [one, two] = await Promise.all([
      hasher.hash('same password 12'),
      hasher.hash('same password 12'),
    ]);
    expect(one).not.toBe(two);
    expect(await hasher.verify('same password 12', one)).toBe(true);
    expect(await hasher.verify('same password 12', two)).toBe(true);
  });

  it('never matches a malformed or foreign hash', async () => {
    for (const bad of [
      '',
      'plaintext',
      '$argon2i$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaA',
      '$argon2id$v=18$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2g',
      '$argon2id$v=19$m=x,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2g',
      '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0',
    ]) {
      expect(await hasher.verify('anything long enough', bad), bad).toBe(false);
    }
  });

  it('the unknown-account check always fails but does the same work', async () => {
    expect(await hasher.verifyAgainstNothing('whatever password')).toBe(false);
  });
});
