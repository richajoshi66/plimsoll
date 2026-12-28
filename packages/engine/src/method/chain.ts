/** A transport chain: legs and hub operations from consignor to consignee. */
import { sha256 } from "../canonical.ts";
import type { Calculated, ChainElement, Factor, Refusal } from "../model.ts";
import { calculate, sumKg } from "./calculate.ts";

export interface ChainResult {
  readonly elements: readonly Calculated[];
  readonly refusals: readonly Refusal[];
  /** Tank-to-wheel sum of the elements that could be calculated. */
  readonly ttwCo2eKg: string;
  /**
   * Null unless every element was calculated and has both stages. GLEC Framework v3.3, Section 1,
   * Chapter 1 requires every element of the chain and the energy supply to be covered.
   */
  readonly wtwCo2eKg: string | null;
}

export function calculateChain(
  elements: readonly ChainElement[],
  factors: readonly Factor[],
): ChainResult {
  const results = elements.map((element) => calculate(element, factors));
  const calculated = results.filter((result) => result.ok);
  const refusals = results.filter((result) => !result.ok);
  const wtw = calculated.map((result) => result.wtwCo2eKg).filter((amount) => amount !== null);
  return {
    elements: calculated,
    refusals,
    ttwCo2eKg: sumKg(calculated.map((result) => result.ttw.co2eKg)),
    wtwCo2eKg: elements.length > 0 && wtw.length === elements.length ? sumKg(wtw) : null,
  };
}

/** One hash for a whole run. Results are sorted first, so the order of work does not matter. */
export const runHash = (results: readonly Calculated[]): string =>
  runHashOf(results.map((result) => result.resultHash));

/** The same, from result hashes that were stored. */
export const runHashOf = (resultHashes: readonly string[]): string =>
  sha256([...resultHashes].sort());
