import {
  calculate,
  decimal,
  isIsoDate,
  parseDecimal,
  type TransportLeg,
  type TransportMode,
} from "@plimsoll/engine";
import { describe, expect, it } from "vitest";

import epa from "../data/us-epa-2025.json" with { type: "json" };
import { FACTOR_SETS, UK_GHG, US_EPA } from "../src/index.ts";

describe.each(FACTOR_SETS.map((set) => [set.id, set] as const))("%s", (_id, set) => {
  it("names its publisher, source, licence, attribution and validity", () => {
    expect(set.publisher).not.toBe("");
    expect(set.attribution).toMatch(/^(Source|Contains public sector information)/);
    expect(set.sourceUrl).toMatch(
      /^https:\/\/(assets\.publishing\.service\.gov\.uk|www\.epa\.gov)\//,
    );
    expect(set.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(set.licence.name).toMatch(/^(Open Government Licence v3\.0|US public domain)/);
    expect(set.licence.url).toMatch(/^https:\/\//);
    expect(["publisher", "convention"]).toContain(set.validity.basis);
    expect(set.validity.note).not.toBe("");
    expect(isIsoDate(set.published)).toBe(true);
    expect(isIsoDate(set.validity.from)).toBe(true);
    if (set.validity.to !== null) expect(isIsoDate(set.validity.to)).toBe(true);
  });

  it("holds only well-formed factors that fit the ledger's numeric(14,8)", () => {
    for (const factor of set.factors) {
      expect(["road", "rail", "sea", "air"]).toContain(factor.mode);
      expect(["ttw", "wtt"]).toContain(factor.stage);
      expect(["kgCO2e/tonne-km", "kgCO2e/short-ton-mile"]).toContain(factor.unit);
      expect(["gcd", "actual"]).toContain(factor.distance?.basis);
      expect(typeof factor.distance?.stated).toBe("boolean");
      expect(factor.category).toMatch(/^[a-z0-9.-]+(\/[a-z0-9.-]+)*$/);
      expect(factor.sourceRef).not.toBe("");
      expect(factor.value).toMatch(/^\d{1,6}\.\d{1,8}$/);
      expect(parseDecimal(factor.value)?.isPositive()).toBe(true);
    }
    expect(new Set(set.factors.map((factor) => factor.id)).size).toBe(set.factors.length);
  });

  it("gives exactly one answer for every category it lists", () => {
    const family = set.id.startsWith("uk-ghg-") ? UK_GHG : US_EPA;
    for (const { mode, category, distance, validFrom } of set.factors) {
      const leg: TransportLeg = {
        kind: "transport",
        id: category,
        mode: mode as TransportMode,
        category,
        mass: { value: "1", unit: "tonne", quality: "primary" },
        distance: { value: "1", unit: "km", basis: distance!.basis, quality: "primary" },
        activityDate: validFrom,
      };
      const result = calculate(leg, family);
      expect(result.ok, `${mode} ${category}`).toBe(true);
      if (result.ok) expect(result.ttw.factor.factorSet).toBe(set.id);
    }
  });
});

describe("what each publisher covers", () => {
  it("UK: every category has fuel burnt and fuel production, in both editions", () => {
    const keys = (set: string, stage: string) =>
      UK_GHG.filter((f) => f.factorSet === set && f.stage === stage).map(
        (f) => `${f.mode} ${f.category}`,
      );
    const expected = keys("uk-ghg-2026", "ttw");
    expect(expected).toHaveLength(121);
    expect(keys("uk-ghg-2026", "wtt")).toEqual(expected);
    expect(keys("uk-ghg-2025", "ttw")).toEqual(expected);
    expect(keys("uk-ghg-2025", "wtt")).toEqual(expected);
  });

  it("UK: leaves out electric and plug-in vans, whose generation is not fuel burnt", () => {
    expect(UK_GHG.filter((f) => /electric/.test(f.category))).toEqual([]);
  });

  it("US EPA: fuel burnt only, per short ton-mile", () => {
    expect(US_EPA.map((f) => [f.mode, f.stage, f.unit])).toEqual([
      ["road", "ttw", "kgCO2e/short-ton-mile"],
      ["rail", "ttw", "kgCO2e/short-ton-mile"],
    ]);
  });

  it("US EPA: the CO2e value is its published gases at AR5 warming potentials", () => {
    for (const { value, gases } of epa.factors) {
      const other = decimal(gases.ch4G)
        .mul(decimal("28"))
        .add(decimal(gases.n2oG).mul(decimal("265")));
      expect(decimal(gases.co2Kg).add(other.mul(decimal("0.001")))).toEqual(decimal(value));
    }
  });
});
