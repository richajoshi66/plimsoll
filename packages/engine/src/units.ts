/**
 * Unit conversions, all exact by definition. International yard and pound agreement (1959):
 * 1 mile = 1.609344 km and 1 lb = 0.45359237 kg, so a short ton of 2,000 lb is 0.90718474 t.
 */
import { decimal } from "./decimal.ts";
import type { DistanceUnit, FactorUnit, MassUnit } from "./model.ts";
import { Rational } from "./rational.ts";

const TONNES: Record<MassUnit, Rational> = {
  kg: decimal("0.001"),
  tonne: Rational.ONE,
  short_ton: decimal("0.90718474"),
};

const KILOMETRES: Record<DistanceUnit, Rational> = {
  km: Rational.ONE,
  mile: decimal("1.609344"),
};

/** One unit of the factor's activity, in tonne-kilometres; null for a factor per tonne. */
const TONNE_KM_PER_UNIT: Record<FactorUnit, Rational | null> = {
  "kgCO2e/tonne-km": Rational.ONE,
  "kgCO2e/short-ton-mile": TONNES.short_ton.mul(KILOMETRES.mile),
  "kgCO2e/tonne": null,
};

export const toTonnes = (value: Rational, unit: MassUnit): Rational => value.mul(TONNES[unit]);

export const toKilometres = (value: Rational, unit: DistanceUnit): Rational =>
  value.mul(KILOMETRES[unit]);

export const tonneKmPerUnit = (unit: FactorUnit): Rational | null => TONNE_KM_PER_UNIT[unit];
