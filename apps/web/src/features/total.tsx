/** A total, or the reason why there is none. A part is never presented as the whole. */
import { Notice } from "@plimsoll/ui";

import type { Schemas } from "../lib/api.ts";
import { count, tonnes } from "../lib/format.ts";

type Totals = Pick<
  Schemas["EmissionsReport"]["total"],
  "wtwCo2eKg" | "legs" | "refused" | "withoutFuelProduction"
>;

const legs = (n: number): string => `${count(n)} ${n === 1 ? "leg" : "legs"}`;

export const whyNoTotal = ({ legs: all, refused, withoutFuelProduction }: Totals): string => {
  if (all === 0) return "There are no shipments here.";
  const reasons = [
    refused > 0 &&
      `${count(refused)} of ${legs(all)} ${refused === 1 ? "has" : "have"} no emission factor that fits`,
    withoutFuelProduction > 0 &&
      `${legs(withoutFuelProduction)} ${withoutFuelProduction === 1 ? "has" : "have"} no factor for fuel production`,
  ].filter((reason) => reason !== false);
  return `There is no total, because ${reasons.join(", and ")}.`;
};

/** In a table: the total, or a dash that a screen reader can read. */
export const TotalCell = ({ of }: { readonly of: Totals }) =>
  of.wtwCo2eKg === null ? (
    <span title={whyNoTotal(of)}>
      <span aria-hidden="true">–</span>
      <span className="visually-hidden">No total</span>
    </span>
  ) : (
    tonnes(of.wtwCo2eKg)
  );

export const TotalNumber = ({ of }: { readonly of: Totals }) =>
  of.wtwCo2eKg === null ? (
    <Notice kind="warn">
      <p>
        <strong>{whyNoTotal(of)}</strong> A total without them would look like a smaller footprint.
      </p>
    </Notice>
  ) : (
    <p>
      <span className="total-number">
        {tonnes(of.wtwCo2eKg)} <span className="unit">t CO₂e</span>
      </span>
    </p>
  );
