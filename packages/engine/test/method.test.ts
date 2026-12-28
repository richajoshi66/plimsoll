import { describe, expect, it } from "vitest";

import {
  calculate,
  calculateChain,
  type Calculated,
  type ChainElement,
  type Factor,
  type RefusalCode,
  type TransportLeg,
} from "../src/index.ts";
import { factor, hub, hubFactors, leg, wtt } from "./support/synthetic.ts";

const road = [factor(), wtt()];

function ok(element: ChainElement, factors: readonly Factor[]): Calculated {
  const result = calculate(element, factors);
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  return result;
}

const distance = (over: Partial<TransportLeg["distance"]>) => ({ ...leg().distance, ...over });

describe("a transport leg", () => {
  it("multiplies mass, distance and intensity, one stage at a time", () => {
    const result = ok(leg(), road);
    expect(result.tonneKm).toBe("2500.0000");
    expect(result.ttw.co2eKg).toBe("250.000000");
    expect(result.wtt?.co2eKg).toBe("50.000000");
    expect(result.wtwCo2eKg).toBe("300.000000");
    expect(result.assumptions).toEqual([]);
  });

  it("carries the exact factors it used", () => {
    const result = ok(leg(), road);
    expect(result.ttw.factor).toBe(road[0]);
    expect(result.wtt?.factor).toBe(road[1]);
  });

  it("does not present fuel burnt alone as a total", () => {
    const result = ok(leg(), [factor()]);
    expect(result.ttw.co2eKg).toBe("250.000000");
    expect(result.wtt).toBeNull();
    expect(result.wtwCo2eKg).toBeNull();
  });

  it("treats a short ton-mile as smaller weight over a longer distance, not as a tonne-km", () => {
    const perShortTonMile = [factor({ unit: "kgCO2e/short-ton-mile" })];
    const american = leg({
      mass: { value: "10", unit: "short_ton", quality: "primary" },
      distance: distance({ value: "250", unit: "mile" }),
    });
    expect(ok(american, perShortTonMile).ttw.co2eKg).toBe("250.000000");
    // 1 tonne-km is 1 / (0.90718474 x 1.609344) = 0.68494... short ton-miles.
    expect(ok(leg(), perShortTonMile).ttw.co2eKg).toBe("171.236123");
  });
});

describe("distance adjustment", () => {
  const planned = distance({ basis: "sfd" });

  it.each([
    ["road", "1.05", "262.500000", ["default_distance_adjustment"]],
    ["sea", "1.15", "287.500000", ["default_distance_adjustment"]],
    ["inland_waterway", "1", "250.000000", []],
    ["rail", "1", "250.000000", ["no_distance_adjustment_available"]],
  ] as const)("adjusts a planned %s distance by %s", (mode, daf, kg, assumptions) => {
    const result = ok(leg({ mode, distance: planned }), [factor({ mode })]);
    expect(result.distanceAdjustment).toBe(daf);
    expect(result.ttw.co2eKg).toBe(kg);
    expect(result.assumptions).toEqual(assumptions);
    // The activity stays on the distance supplied; only the emission is adjusted.
    expect(result.tonneKm).toBe("2500.0000");
  });

  it("adds nothing to a great-circle flight distance: the factor already includes the detour", () => {
    const air = [factor({ mode: "air", distance: { basis: "gcd", stated: true } })];
    const result = ok(leg({ mode: "air", distance: distance({ basis: "gcd" }) }), air);
    expect(result.distanceAdjustment).toBe("1");
    expect(result.ttw.co2eKg).toBe("250.000000");
  });

  it("says so when the factor's distance basis is our reading", () => {
    const guessed = [factor({ distance: { basis: "actual", stated: false } })];
    expect(ok(leg(), guessed).assumptions).toEqual(["factor_distance_basis_assumed"]);
    expect(ok(leg({ distance: planned }), guessed).assumptions).toEqual([
      "default_distance_adjustment",
      "factor_distance_basis_assumed",
    ]);
  });
});

describe("a hub", () => {
  it("is calculated per tonne, with no distance", () => {
    const result = ok(hub(), hubFactors);
    expect(result.tonneKm).toBeNull();
    expect(result.wtwCo2eKg).toBe("20.000000");
  });

  it("converts the mass to metric tonnes", () => {
    const short = hub({ mass: { value: "10", unit: "short_ton", quality: "primary" } });
    expect(ok(short, hubFactors).ttw.co2eKg).toBe("13.607771");
  });
});

describe("refusals", () => {
  const air = { mode: "air" } as const;
  const cases: [name: string, code: RefusalCode, element: ChainElement, factors: Factor[]][] = [
    ["no factor for the category", "no_factor", leg({ category: "synthetic/other" }), road],
    ["no factor for the mode", "no_factor", leg({ mode: "rail" }), road],
    ["the day before validity", "no_factor", leg({ activityDate: "2024-12-31" }), road],
    ["the day validity ends", "no_factor", leg({ activityDate: "2026-01-01" }), road],
    ["fuel production alone", "no_factor", leg(), [wtt()]],
    ["two factors for one stage", "ambiguous_factor", leg(), [factor(), factor({ id: "b" })]],
    ["two for fuel production", "ambiguous_factor", leg(), [...road, wtt({ id: "b" })]],
    ["two publishers", "ambiguous_factor", leg(), [factor(), wtt({ factorSet: "synthetic-2" })]],
    [
      "stages on different distances",
      "ambiguous_factor",
      leg(),
      [factor(), wtt({ distance: { basis: "gcd", stated: true } })],
    ],
    ["a hub factor on a leg", "unit_mismatch", leg(), [factor({ unit: "kgCO2e/tonne" })]],
    [
      "a leg factor on a hub",
      "unit_mismatch",
      hub(),
      [{ ...hubFactors[0]!, unit: "kgCO2e/tonne-km" }],
    ],
    [
      "an actual flight distance on a great-circle factor",
      "distance_basis_mismatch",
      leg(air),
      [factor({ ...air, distance: { basis: "gcd", stated: true } })],
    ],
    [
      "a planned flight distance on an actual-distance factor",
      "distance_basis_mismatch",
      leg({ ...air, distance: distance({ basis: "sfd" }) }),
      [factor(air)],
    ],
    [
      "a leg factor with no distance",
      "distance_basis_mismatch",
      leg(),
      [factor({ distance: null })],
    ],
    ["zero mass", "invalid_quantity", leg({ mass: { ...leg().mass, value: "0" } }), road],
    ["negative mass", "invalid_quantity", hub({ mass: { ...hub().mass, value: "-1" } }), road],
    ["zero distance", "invalid_quantity", leg({ distance: distance({ value: "0.0" }) }), road],
    ["a factor of zero", "invalid_quantity", leg(), [factor({ value: "0" })]],
    [
      "more tonne-km than the ledger holds",
      "invalid_quantity",
      leg({ mass: { ...leg().mass, value: "4000000000" } }),
      road,
    ],
    [
      "more CO2e than the ledger holds",
      "invalid_quantity",
      hub({ mass: { ...hub().mass, value: "9000000000" } }),
      [...hubFactors],
    ],
    ["an impossible date", "invalid_date", leg({ activityDate: "2025-02-29" }), road],
    ["a date with a time", "invalid_date", leg({ activityDate: "2025-06-15T00:00Z" }), road],
  ];

  it.each(cases)("refuses %s", (_name, code, element, factors) => {
    const result = calculate(element, factors);
    expect(result).toMatchObject({ ok: false, elementId: element.id, code });
  });

  it("includes the first valid day, leap days and an open-ended factor", () => {
    expect(calculate(leg({ activityDate: "2025-01-01" }), road).ok).toBe(true);
    const open = [factor({ validTo: null })];
    expect(calculate(leg({ activityDate: "2028-02-29" }), open).ok).toBe(true);
    expect(calculate(leg({ activityDate: "2100-02-29" }), open).ok).toBe(false);
    expect(calculate(leg({ activityDate: "2025-04-31" }), road).ok).toBe(false);
  });
});

describe("data quality", () => {
  it.each([
    ["primary", "primary", "primary", "primary"],
    ["primary", "modelled", "primary", "modelled"],
    ["modelled", "primary", "default", "default"],
  ] as const)("is the weakest of mass %s, distance %s and factor %s", (m, d, f, expected) => {
    const element = leg({
      mass: { ...leg().mass, quality: m },
      distance: distance({ quality: d }),
    });
    expect(ok(element, [factor({ quality: f })]).quality).toBe(expected);
  });
});

describe("a transport chain", () => {
  const chain = [leg(), hub(), leg({ id: "leg-2", distance: distance({ value: "50" }) })];

  it("adds legs and hubs", () => {
    const result = calculateChain(chain, [...road, ...hubFactors]);
    expect(result.refusals).toEqual([]);
    expect(result.ttwCo2eKg).toBe("315.000000");
    expect(result.wtwCo2eKg).toBe("380.000000");
  });

  it("gives no total when one element could not be calculated", () => {
    const result = calculateChain(chain, road);
    expect(result.elements).toHaveLength(2);
    expect(result.refusals).toMatchObject([{ elementId: "hub-1", code: "no_factor" }]);
    expect(result.wtwCo2eKg).toBeNull();
  });

  it("gives no total for an empty chain", () => {
    expect(calculateChain([], road).wtwCo2eKg).toBeNull();
  });
});
