/** Decimal strings in and out. This is the only place text becomes a quantity, or a quantity text. */
import { Rational } from "./rational.ts";

/** Plain digits only: no sign, exponent, separator or space. Bounded, so input cannot be huge. */
const DECIMAL = /^\d{1,15}(\.\d{1,15})?$/;

/** Returns undefined when the text is not a plain, non-negative decimal. */
export function parseDecimal(text: string): Rational | undefined {
  if (!DECIMAL.test(text)) return undefined;
  const [whole, fraction = ""] = text.split(".");
  return Rational.of(BigInt(`${whole}${fraction}`), 10n ** BigInt(fraction.length));
}

/** For constants written in the source, where a bad value is a bug and not bad input. */
export function decimal(text: string): Rational {
  const value = parseDecimal(text);
  if (!value) throw new RangeError(`not a plain decimal: ${text}`);
  return value;
}

/**
 * Rounds half to even at a fixed number of places. Half-even has no upward drift when a ledger
 * adds many rounded entries, and it is what a reader can check by hand.
 */
export function toFixedHalfEven(value: Rational, places: number): string {
  const negative = value.num < 0n;
  const scaled = (negative ? -value.num : value.num) * 10n ** BigInt(places);
  let quotient = scaled / value.den;
  const twiceRemainder = 2n * (scaled % value.den);
  if (twiceRemainder > value.den || (twiceRemainder === value.den && quotient % 2n === 1n)) {
    quotient += 1n;
  }
  const digits = quotient.toString().padStart(places + 1, "0");
  const cut = digits.length - places;
  const text = places === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
  return negative && quotient !== 0n ? `-${text}` : text;
}
