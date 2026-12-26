/** Raised when money or volume input or arithmetic is refused. The message is safe to show. */
export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

/**
 * Divides and rounds once, half away from zero, in integers (backend.md 6.11).
 * `Math.round` is never used for money: it rounds halves toward positive infinity.
 */
export function divideRounded(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new MoneyError('Cannot divide by zero.');
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const quotient = n / d;
  const remainder = n % d;
  const rounded = remainder * 2n >= d ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

/**
 * Turns a `BigInt` result back into a number. The result must be a safe
 * integer; otherwise the operation throws instead of losing precision.
 * `BigInt` never leaves the money utility.
 */
export function toSafeInteger(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new MoneyError('The result is too large to hold exactly.');
  }
  return Number(value);
}

/** True for a whole number that JavaScript holds exactly. */
export function isSafeWholeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * Reads a canonical, unsigned decimal string (dot separator, no grouping, no
 * sign, no exponent, no stray leading zeros) into whole and fraction digits.
 * It never parses through a floating-point number and never rounds: more
 * fraction digits than `maxFractionDigits` is refused (CLAUDE.md sec. 5.9).
 */
export function readCanonicalDecimal(
  input: string,
  maxFractionDigits: number,
): { whole: string; fraction: string } {
  if (typeof input !== 'string' || !/^(0|[1-9]\d*)(\.\d+)?$/.test(input)) {
    throw new MoneyError(
      'Enter a plain number with a dot for decimals, no commas, spaces or signs.',
    );
  }
  const [whole = '', fraction = ''] = input.split('.');
  if (fraction.length > maxFractionDigits) {
    throw new MoneyError(
      maxFractionDigits === 0
        ? 'Enter a whole number.'
        : `Use at most ${maxFractionDigits} decimal places.`,
    );
  }
  return { whole, fraction };
}
