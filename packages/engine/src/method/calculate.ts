/**
 * The method: activity multiplied by intensity, for each element of a transport chain.
 * GLEC Framework v3.3, Section 1, Chapter 2 ("Calculation steps").
 */
import { type Canonical, sha256 } from "../canonical.ts";
import { isIsoDate } from "../dates.ts";
import { decimal, parseDecimal, toFixedHalfEven } from "../decimal.ts";
import { selectFactor } from "../factors/select.ts";
import type {
  Amount,
  Assumption,
  Calculated,
  ChainElement,
  Factor,
  Refusal,
  RefusalCode,
  Result,
} from "../model.ts";
import { weakest } from "../quality.ts";
import { Rational } from "../rational.ts";
import { tonneKmPerUnit, toKilometres, toTonnes } from "../units.ts";
import { adjustDistance } from "./distance.ts";

/** Any change that can alter a result, a rounding or a hash needs a new version. */
export const METHOD_VERSION = "plimsoll/1";

/** Decimal places kept in the ledger: a milligram of CO2e, and a tenth of a kilogram-kilometre. */
const CO2E_PLACES = 6;
const TONNE_KM_PLACES = 4;

/** What the ledger's columns can hold: ten million tonnes of CO2e, a trillion tonne-km. */
const CO2E_LIMIT = decimal("10000000000");
const TONNE_KM_LIMIT = decimal("1000000000000");

/**
 * Calculates one element with the factors of one factor set.
 *
 * The caller chooses which factors were known at the time; the engine chooses among them by mode,
 * category and activity date.
 */
export function calculate(element: ChainElement, factors: readonly Factor[]): Result {
  const refuse = (code: RefusalCode, message: string): Refusal => ({
    ok: false,
    elementId: element.id,
    code,
    message,
  });

  if (!isIsoDate(element.activityDate)) {
    return refuse("invalid_date", `not a calendar date: ${element.activityDate}`);
  }
  const mass = positive(element.mass.value);
  if (!mass) return refuse("invalid_quantity", `mass must be above zero: ${element.mass.value}`);
  const tonnes = toTonnes(mass, element.mass.unit);

  let tonneKm: Rational | null = null;
  if (element.kind === "transport") {
    const { value, unit } = element.distance;
    const distance = positive(value);
    if (!distance) return refuse("invalid_quantity", `distance must be above zero: ${value}`);
    // Transport activity: mass times distance. GLEC v3.3, Section 1, Chapter 2.
    tonneKm = tonnes.mul(toKilometres(distance, unit));
    if (!tonneKm.isBelow(TONNE_KM_LIMIT)) {
      return refuse("invalid_quantity", "too many tonne-kilometres for one leg");
    }
  }

  const ttw = selectFactor(factors, element, "ttw");
  const wtt = selectFactor(factors, element, "wtt");
  if (!ttw.found) {
    return ttw.matches.length === 0
      ? refuse("no_factor", `no factor for ${element.category} on ${element.activityDate}`)
      : refuse("ambiguous_factor", `several factors: ${ids(ttw.matches)}`);
  }
  if (!wtt.found && wtt.matches.length > 0) {
    return refuse("ambiguous_factor", `several factors: ${ids(wtt.matches)}`);
  }
  if (wtt.found && !belongTogether(ttw.found, wtt.found)) {
    return refuse("ambiguous_factor", `do not belong together: ${ids([ttw.found, wtt.found])}`);
  }

  const used = wtt.found ? [ttw.found, wtt.found] : [ttw.found];
  const amounts: string[] = [];
  const assumptions = new Set<Assumption>();
  let multiplier = Rational.ONE;
  for (const factor of used) {
    const intensity = positive(factor.value);
    if (!intensity) return refuse("invalid_quantity", `factor ${factor.id} is not above zero`);

    // A factor per tonne belongs to a hub and a factor per tonne-km to a leg, never the reverse.
    const perUnit = tonneKmPerUnit(factor.unit);
    let activity = tonnes;
    if (element.kind === "transport") {
      if (!perUnit || !tonneKm) {
        return refuse("unit_mismatch", `${factor.id} is per tonne, and a leg needs per tonne-km`);
      }
      const adjustment = adjustDistance(element, factor);
      if (!adjustment) {
        return refuse(
          "distance_basis_mismatch",
          `${factor.id} expects ${factor.distance?.basis ?? "no"} distance, not ${element.distance.basis}`,
        );
      }
      multiplier = adjustment.multiplier;
      for (const assumption of adjustment.assumptions) assumptions.add(assumption);
      activity = tonneKm.div(perUnit).mul(multiplier);
    } else if (perUnit) {
      return refuse("unit_mismatch", `${factor.id} is per tonne-km, and a hub needs per tonne`);
    }
    const co2e = activity.mul(intensity);
    if (!co2e.isBelow(CO2E_LIMIT)) {
      return refuse("invalid_quantity", "too much CO2e for one element");
    }
    // The only rounding of an emission anywhere.
    amounts.push(toFixedHalfEven(co2e, CO2E_PLACES));
  }

  const [ttwKg = "", wttKg] = amounts;
  const wttAmount: Amount | null =
    wtt.found && wttKg !== undefined ? { co2eKg: wttKg, factor: wtt.found } : null;
  const inputHash = sha256({
    method: METHOD_VERSION,
    element: describeElement(element),
    factors: used.map(describeFactor),
  });
  const answer = {
    tonneKm: tonneKm && toFixedHalfEven(tonneKm, TONNE_KM_PLACES),
    ttwCo2eKg: ttwKg,
    wttCo2eKg: wttAmount?.co2eKg ?? null,
    wtwCo2eKg: wttAmount ? sumKg([ttwKg, wttAmount.co2eKg]) : null,
  };
  const result: Calculated = {
    ok: true,
    elementId: element.id,
    methodVersion: METHOD_VERSION,
    tonneKm: answer.tonneKm,
    distanceAdjustment: plain(multiplier),
    ttw: { co2eKg: ttwKg, factor: ttw.found },
    wtt: wttAmount,
    wtwCo2eKg: answer.wtwCo2eKg,
    quality: weakest(
      element.mass.quality,
      ...(element.kind === "transport" ? [element.distance.quality] : []),
      ...used.map((factor) => factor.quality),
    ),
    assumptions: [...assumptions].sort(),
    inputHash,
    resultHash: sha256({ inputHash, answer }),
  };
  return result;
}

/** Adds ledger amounts exactly. There is no further rounding, so a total equals its rows. */
export function sumKg(amounts: readonly string[]): string {
  const total = amounts.reduce((sum, amount) => {
    const value = parseDecimal(amount);
    if (!value) throw new RangeError(`not a ledger amount: ${amount}`);
    return sum.add(value);
  }, Rational.ZERO);
  return toFixedHalfEven(total, CO2E_PLACES);
}

function positive(text: string): Rational | undefined {
  const value = parseDecimal(text);
  return value?.isPositive() ? value : undefined;
}

/** Both stages of one published figure: same edition, same kind of distance. */
const belongTogether = (ttw: Factor, wtt: Factor): boolean =>
  ttw.factorSet === wtt.factorSet && ttw.distance?.basis === wtt.distance?.basis;

const ids = (factors: readonly Factor[]): string => factors.map((factor) => factor.id).join(", ");

/** "10", "10.0" and "010" are the same quantity and must hash the same. */
function plain(value: Rational): string {
  return toFixedHalfEven(value, 15).replace(/\.?0+$/, "");
}

function plainText(text: string): string {
  const value = parseDecimal(text);
  return value ? plain(value) : text;
}

function describeElement(element: ChainElement): Canonical {
  const mass = { ...element.mass, value: plainText(element.mass.value) };
  if (element.kind === "hub") return { ...element, mass };
  return {
    ...element,
    mass,
    distance: { ...element.distance, value: plainText(element.distance.value) },
  };
}

function describeFactor(factor: Factor): Canonical {
  return { ...factor, distance: factor.distance && { ...factor.distance } };
}
