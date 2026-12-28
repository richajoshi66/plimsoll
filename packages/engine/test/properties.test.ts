import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  calculate,
  calculateChain,
  canonicalJson,
  decimal,
  type Factor,
  isIsoDate,
  Rational,
  runHash,
  sha256,
  sumKg,
  type TransportLeg,
  weakest,
} from "../src/index.ts";
import { factor, leg, wtt } from "./support/synthetic.ts";

/** Decimal text such as "12.0345", never zero. */
const quantity = (maxWhole: number) =>
  fc
    .tuple(fc.integer({ min: 0, max: maxWhole }), fc.integer({ min: 1, max: 9999 }))
    .map(([whole, part]) => `${whole}.${part.toString().padStart(4, "0")}`);

const aLeg = fc
  .record({
    mass: quantity(1000),
    massUnit: fc.constantFrom("kg", "tonne", "short_ton"),
    distance: quantity(20_000),
    distanceUnit: fc.constantFrom("km", "mile"),
    basis: fc.constantFrom("sfd", "actual"),
  })
  .map((r): TransportLeg =>
    leg({
      mass: { value: r.mass, unit: r.massUnit, quality: "primary" },
      distance: { value: r.distance, unit: r.distanceUnit, basis: r.basis, quality: "primary" },
    }),
  );

const someFactors = fc
  .record({
    ttw: quantity(2),
    wtt: quantity(1),
    unit: fc.constantFrom("kgCO2e/tonne-km", "kgCO2e/short-ton-mile"),
  })
  .map((r): Factor[] => [
    factor({ value: r.ttw, unit: r.unit }),
    wtt({ value: r.wtt, unit: r.unit }),
  ]);

const legs = fc
  .array(aLeg, { minLength: 1, maxLength: 12 })
  .map((all) => all.map((one, i) => ({ ...one, id: `leg-${i}` })));

const ttwKg = (element: TransportLeg, factors: readonly Factor[]): Rational => {
  const result = calculate(element, factors);
  if (!result.ok) throw new Error(result.message);
  return decimal(result.ttw.co2eKg);
};

const difference = (a: Rational, b: Rational): Rational => {
  const gap = a.add(b.mul(Rational.of(-1n)));
  return gap.num < 0n ? gap.mul(Rational.of(-1n)) : gap;
};

const MICRO = decimal("0.000001");

describe("the method", () => {
  it("gives the same answer and hashes every time", async () => {
    await fc.assert(
      fc.property(aLeg, someFactors, (element, factors) => {
        const again = structuredClone({ element, factors });
        expect(calculate(again.element, again.factors)).toEqual(calculate(element, factors));
      }),
    );
  });

  it("does not depend on the order of factors, legs or object keys", async () => {
    await fc.assert(
      fc.property(legs, someFactors, (elements, factors) => {
        const forward = calculateChain(elements, factors);
        const reordered = elements
          .map((e) => Object.fromEntries(Object.entries(e).reverse()) as unknown as TransportLeg)
          .reverse();
        const backward = calculateChain(reordered, [...factors].reverse());
        expect(backward.wtwCo2eKg).toBe(forward.wtwCo2eKg);
        expect(runHash(backward.elements)).toBe(runHash(forward.elements));
      }),
    );
  });

  it("reports a total equal to its rows, to the last digit", async () => {
    await fc.assert(
      fc.property(legs, someFactors, (elements, factors) => {
        const chain = calculateChain(elements, factors);
        const rows = chain.elements.flatMap((e) => [e.ttw.co2eKg, e.wtt!.co2eKg]);
        expect(chain.wtwCo2eKg).toBe(sumKg(rows));
      }),
    );
  });

  it("agrees whichever units the same shipment is written in", async () => {
    await fc.assert(
      fc.property(quantity(1000), quantity(20_000), someFactors, (mass, km, factors) => {
        const inTonnes = leg({ mass: { value: mass, unit: "tonne", quality: "primary" } });
        const kg = `${BigInt(mass.replace(".", ""))}`;
        const inKg = leg({ mass: { value: kg, unit: "kg", quality: "primary" } });
        const distance = { ...leg().distance, value: km };
        // `kg` holds mass x 10^4, so ten times the mass in kg: compare against ten loads.
        const ten = Array.from({ length: 10 }, () => ttwKg({ ...inTonnes, distance }, factors));
        const sum = ten.reduce((a, b) => a.add(b), Rational.ZERO);
        const gap = difference(sum, ttwKg({ ...inKg, distance }, factors));
        expect(gap.isBelow(decimal("0.0000056"))).toBe(true);
      }),
    );
  });

  it("changes by less than the rounding when a load is split in two", async () => {
    const units = fc.bigInt({ min: 1n, max: 10n ** 7n });
    const grams = (n: bigint) => `${n / 1000n}.${(n % 1000n).toString().padStart(3, "0")}`;
    await fc.assert(
      fc.property(units, units, someFactors, (a, b, factors) => {
        const part = (n: bigint) =>
          ttwKg(leg({ mass: { value: grams(n), unit: "kg", quality: "primary" } }), factors);
        expect(difference(part(a).add(part(b)), part(a + b)).isBelow(MICRO.mul(decimal("2")))).toBe(
          true,
        );
      }),
    );
  });

  it("changes the input hash when anything that matters changes", () => {
    const factors = [factor(), wtt()];
    const hash = (element: TransportLeg, using: Factor[] = factors) => {
      const result = calculate(element, using);
      return result.ok ? result.inputHash : "refused";
    };
    const base = leg();
    const variants = [
      hash(base),
      hash({ ...base, id: "leg-2" }),
      hash({ ...base, activityDate: "2025-06-16" }),
      hash({ ...base, mass: { ...base.mass, value: "10.1" } }),
      hash({ ...base, mass: { ...base.mass, unit: "kg" } }),
      hash({ ...base, mass: { ...base.mass, quality: "modelled" } }),
      hash({ ...base, distance: { ...base.distance, basis: "sfd" } }),
      hash(base, [factor({ value: "0.11" }), wtt()]),
      hash(base, [factor({ sourceRef: "another page" }), wtt()]),
      hash(base, [factor()]),
    ];
    expect(new Set(variants).size).toBe(variants.length);
    // The same quantity written differently is the same input.
    expect(hash({ ...base, mass: { ...base.mass, value: "010.00" } })).toBe(hash(base));
  });
});

describe("canonical text", () => {
  it("sorts keys and matches a known digest", () => {
    expect(canonicalJson({ b: [true, null], a: "é" })).toBe('{"a":"é","b":[true,null]}');
    // printf '{"a":"1"}' | sha256sum
    expect(sha256({ a: "1" })).toBe(
      "9afeb0f2b203f254312ec8ded441d0318b7c34c57f8695ede42d2215a30c0960",
    );
  });

  it("refuses values with no single text form", () => {
    expect(() => canonicalJson(1 as never)).toThrow(TypeError);
    expect(() => canonicalJson({ a: undefined } as never)).toThrow(TypeError);
  });
});

describe("small pieces", () => {
  it("agrees with the calendar on every date text", async () => {
    const part = (max: number) => fc.integer({ min: 0, max });
    await fc.assert(
      fc.property(part(2999), part(13), part(32), (y, m, d) => {
        const two = (n: number) => n.toString().padStart(2, "0");
        const text = `${y.toString().padStart(4, "0")}-${two(m)}-${two(d)}`;
        const parsed = new Date(`${text}T00:00:00Z`);
        const real = !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(text);
        expect(isIsoDate(text)).toBe(real);
      }),
      { numRuns: 1000 },
    );
  });

  it("grades nothing as the weakest, and refuses to add what is not an amount", () => {
    expect(weakest()).toBe("default");
    expect(() => sumKg(["1.0", "x"])).toThrow(RangeError);
  });
});
