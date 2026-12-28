/**
 * Reconciling the distance supplied with the distance a factor was built on.
 *
 * GLEC Framework v3.3, Section 1, Chapter 2, "Calculation of the TCE emissions": when the two are
 * of different types, emissions are multiplied by a distance adjustment factor (DAF).
 */
import { decimal } from "../decimal.ts";
import type { Assumption, Factor, TransportLeg, TransportMode } from "../model.ts";
import { Rational } from "../rational.ts";

/**
 * General values, for a shortest-feasible distance and a factor built on actual distance.
 *
 * - road 1.05: Section 4, Module 5, Annex 3, "Road Example 1". Section 1, Chapter 4, "Road" allows
 *   a general estimate where nothing specific is known.
 * - sea 1.15: Section 1, Chapter 4, "Sea", which reports the Clean Cargo recommendation.
 * - inland waterway 1: Section 1, Chapter 4, "Inland waterways" says none has to be applied.
 * - rail null: Section 1, Chapter 4, "Rail" gives no general value.
 * - air null: air factors here are built on the great-circle distance and need none.
 */
const GENERAL_DAF: Record<TransportMode, Rational | null> = {
  road: decimal("1.05"),
  sea: decimal("1.15"),
  inland_waterway: Rational.ONE,
  rail: null,
  air: null,
};

export interface Adjustment {
  readonly multiplier: Rational;
  readonly assumptions: readonly Assumption[];
}

/** Returns undefined when the two distances cannot be reconciled without inventing a number. */
export function adjustDistance(leg: TransportLeg, factor: Factor): Adjustment | undefined {
  if (!factor.distance) return undefined;
  const assumed: Assumption[] = factor.distance.stated ? [] : ["factor_distance_basis_assumed"];
  if (leg.distance.basis === factor.distance.basis) {
    return { multiplier: Rational.ONE, assumptions: assumed };
  }
  if (leg.distance.basis !== "sfd" || factor.distance.basis !== "actual") return undefined;
  if (leg.mode === "air") return undefined;

  const daf = GENERAL_DAF[leg.mode];
  if (!daf) {
    return {
      multiplier: Rational.ONE,
      assumptions: [...assumed, "no_distance_adjustment_available"],
    };
  }
  if (daf.equals(Rational.ONE)) return { multiplier: daf, assumptions: assumed };
  return { multiplier: daf, assumptions: [...assumed, "default_distance_adjustment"] };
}
