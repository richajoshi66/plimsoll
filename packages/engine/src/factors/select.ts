/**
 * Chooses the one factor for an element. It never falls back to a neighbouring category, another
 * publisher or another year: a gap is reported, because a substituted factor is an invented one.
 */
import type { ChainElement, Factor, Stage } from "../model.ts";

export type Selection =
  { readonly found: Factor } | { readonly found: null; readonly matches: readonly Factor[] };

export function selectFactor(
  factors: readonly Factor[],
  element: ChainElement,
  stage: Stage,
): Selection {
  const mode = element.kind === "hub" ? "hub" : element.mode;
  const matches = factors.filter(
    (factor) =>
      factor.stage === stage &&
      factor.mode === mode &&
      factor.category === element.category &&
      factor.validFrom <= element.activityDate &&
      (factor.validTo === null || element.activityDate < factor.validTo),
  );
  const [only, second] = matches;
  return only && !second ? { found: only } : { found: null, matches };
}
