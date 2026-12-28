import { calculate, type Factor, type TransportLeg } from "@plimsoll/engine";
import { describe, expect, it } from "vitest";

import { UK_GHG, US_EPA } from "../src/index.ts";
import golden from "./vectors/golden.json" with { type: "json" };

const FACTORS: Record<string, readonly Factor[]> = { "uk-ghg": UK_GHG, "us-epa": US_EPA };

/** The expected values come from tools/check_vectors.py, which shares no code with the engine. */
describe("golden vectors", () => {
  it.each(golden.vectors)("$name: $title", ({ element, factors, expected }) => {
    const result = calculate(element as TransportLeg, FACTORS[factors]!);
    if (!result.ok) throw new Error(result.message);
    expect({
      tonneKm: result.tonneKm,
      distanceAdjustment: result.distanceAdjustment,
      ttwFactor: result.ttw.factor.id,
      ttwCo2eKg: result.ttw.co2eKg,
      wttCo2eKg: result.wtt?.co2eKg ?? null,
      wtwCo2eKg: result.wtwCo2eKg,
      inputHash: result.inputHash,
    }).toEqual(expected);
  });
});
