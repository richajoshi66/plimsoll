/**
 * Exact fractions on BigInt. Every quantity in the engine is one of these until the single
 * rounding at the end, so no result depends on the order of operations or on the machine.
 */
export class Rational {
  readonly num: bigint;
  readonly den: bigint;

  /** Lowest terms, positive denominator: equal values always have equal fields. */
  private constructor(num: bigint, den: bigint) {
    this.num = num;
    this.den = den;
  }

  static of(num: bigint, den = 1n): Rational {
    if (den === 0n) throw new RangeError("division by zero");
    const sign = den < 0n ? -1n : 1n;
    const divisor = gcd(num < 0n ? -num : num, den < 0n ? -den : den);
    return new Rational((sign * num) / divisor, (sign * den) / divisor);
  }

  static readonly ZERO = Rational.of(0n);
  static readonly ONE = Rational.of(1n);

  add(other: Rational): Rational {
    return Rational.of(this.num * other.den + other.num * this.den, this.den * other.den);
  }

  mul(other: Rational): Rational {
    return Rational.of(this.num * other.num, this.den * other.den);
  }

  div(other: Rational): Rational {
    return Rational.of(this.num * other.den, this.den * other.num);
  }

  equals(other: Rational): boolean {
    return this.num === other.num && this.den === other.den;
  }

  isBelow(other: Rational): boolean {
    return this.num * other.den < other.num * this.den;
  }

  isPositive(): boolean {
    return this.num > 0n;
  }
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}
