import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { decimal, parseDecimal, Rational, toFixedHalfEven } from "../src/index.ts";

const rational = fc
  .tuple(
    fc.bigInt({ min: -(10n ** 20n), max: 10n ** 20n }),
    fc.bigInt({ min: 1n, max: 10n ** 12n }),
  )
  .map(([num, den]) => Rational.of(num, den));

describe("Rational", () => {
  it("adds one tenth and two tenths exactly, which a JavaScript number cannot", () => {
    expect(decimal("0.1").add(decimal("0.2")).equals(decimal("0.3"))).toBe(true);
    expect(0.1 + 0.2 === 0.3).toBe(false);
  });

  it("keeps one form per value, whatever signs and factors it was built with", () => {
    expect(Rational.of(-6n, -4n)).toEqual(Rational.of(3n, 2n));
    expect(Rational.of(6n, -4n)).toEqual(Rational.of(-3n, 2n));
    expect(Rational.of(0n, -7n)).toEqual(Rational.ZERO);
  });

  it("knows zero is not positive", () => {
    expect([Rational.of(-1n), Rational.ZERO, Rational.ONE].map((r) => r.isPositive())).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("refuses to divide by zero", () => {
    expect(() => Rational.of(1n, 0n)).toThrow(RangeError);
    expect(() => Rational.ONE.div(Rational.ZERO)).toThrow(RangeError);
  });

  it("obeys the laws that make the order of operations irrelevant", async () => {
    await fc.assert(
      fc.property(rational, rational, rational, (a, b, c) => {
        expect(a.add(b)).toEqual(b.add(a));
        expect(a.add(b).add(c)).toEqual(a.add(b.add(c)));
        expect(a.mul(b).mul(c)).toEqual(a.mul(b.mul(c)));
        expect(a.mul(b.add(c))).toEqual(a.mul(b).add(a.mul(c)));
      }),
    );
  });

  it("undoes a multiplication with a division", async () => {
    await fc.assert(
      fc.property(rational, rational, (a, b) => {
        fc.pre(b.num !== 0n);
        expect(a.mul(b).div(b)).toEqual(a);
      }),
    );
  });
});

describe("decimal text", () => {
  it.each(["", "-1", "+1", "1e3", "1,000", " 1", "1.", ".5", "NaN", "1.2.3", "1".repeat(16), "١"])(
    "refuses %j",
    (text) => {
      expect(parseDecimal(text)).toBeUndefined();
      expect(() => decimal(text)).toThrow(RangeError);
    },
  );

  it.each([
    ["0.0000005", 6, "0.000000"], // a tie goes to the even neighbour, down
    ["0.0000015", 6, "0.000002"], // and up
    ["0.0000025", 6, "0.000002"],
    ["0.00000251", 6, "0.000003"], // just over a tie always goes up
    ["12.5", 0, "12"],
    ["13.5", 0, "14"],
    ["999.9999999", 6, "1000.000000"],
  ])("rounds %s at %i places to %s", (text, places, expected) => {
    expect(toFixedHalfEven(decimal(text), places)).toBe(expected);
  });

  it("rounds negatives symmetrically and never writes minus zero", () => {
    expect(toFixedHalfEven(Rational.of(-3n, 2n), 0)).toBe("-2");
    expect(toFixedHalfEven(Rational.of(-1n, 10n), 0)).toBe("0");
  });

  it("returns the same value it was given when no rounding is needed", async () => {
    await fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 20n }), (units) => {
        const value = Rational.of(units, 10n ** 6n);
        const [whole, part] = toFixedHalfEven(value, 6).split(".");
        expect(BigInt(`${whole!}${part!}`)).toBe(units);
      }),
    );
  });

  it("is never more than half a unit away from the exact value", async () => {
    await fc.assert(
      fc.property(rational, (value) => {
        const rounded = BigInt(toFixedHalfEven(value, 3).replace(".", ""));
        const gap = Rational.of(rounded).add(value.mul(Rational.of(-1000n)));
        expect(2n * (gap.num < 0n ? -gap.num : gap.num) <= gap.den).toBe(true);
      }),
    );
  });
});
