/**
 * The rows of one shipment become the same input the API takes, checked by the same schema. If
 * any row is wrong the shipment is rejected: without that leg, it would look like a removal.
 */
import type { RowError, RowReader, ShipmentInput, StagedRow } from "@plimsoll/db";

import { ShipmentInput as Schema } from "../schemas.ts";
import { type Column, ROW_PROBLEM } from "./csv.ts";

/** Every row of a shipment repeats these, and they must agree. */
const SHARED = ["customer_ref", "customer_name", "origin", "destination"] as const;
const DISTANCE = ["distance", "distance_unit", "distance_basis", "distance_quality"] as const;

/** Where a problem found by the schema stands in the file. */
const COLUMN_OF: Readonly<Record<string, Column>> = {
  externalId: "shipment_ref",
  "customer.externalId": "customer_ref",
  "customer.name": "customer_name",
  origin: "origin",
  destination: "destination",
  id: "leg_ref",
  mode: "mode",
  category: "category",
  "mass.value": "mass",
  "mass.unit": "mass_unit",
  "mass.quality": "mass_quality",
  "distance.value": "distance",
  "distance.unit": "distance_unit",
  "distance.basis": "distance_basis",
  "distance.quality": "distance_quality",
  activityDate: "activity_date",
};

export const readShipment: RowReader = (rows) => {
  const [first] = rows;
  if (!first) return [];
  const errors: RowError[] = rows.flatMap(({ line, cells }) => {
    const problem = cells[ROW_PROBLEM];
    return problem === undefined ? [] : [{ line, column: null, message: problem }];
  });
  if (errors.length > 0) return errors;

  const lineOfLeg = new Map<string, number>();
  for (const { line, cells } of rows) {
    for (const column of SHARED) {
      if (cells[column] !== first.cells[column]) {
        errors.push({ line, column, message: `differs from line ${first.line}` });
      }
    }
    const reference = cells["leg_ref"] ?? "";
    const earlier = lineOfLeg.get(reference);
    if (earlier !== undefined) {
      errors.push({ line, column: "leg_ref", message: `already used on line ${earlier}` });
    }
    lineOfLeg.set(reference, line);
    if (cells["mode"] === "hub") {
      for (const column of DISTANCE.filter((name) => cells[name] !== "")) {
        errors.push({ line, column, message: "must be empty for a hub" });
      }
    }
  }

  const { cells } = first;
  const parsed = Schema.safeParse({
    externalId: cells["shipment_ref"],
    customer: { externalId: cells["customer_ref"], name: cells["customer_name"] },
    origin: cells["origin"],
    destination: cells["destination"],
    legs: rows.map(toElement),
  });
  if (parsed.success && errors.length === 0) return parsed.data satisfies ShipmentInput;
  for (const issue of parsed.error?.issues ?? []) {
    const isLeg = issue.path[0] === "legs" && typeof issue.path[1] === "number";
    const row = (isLeg ? rows[issue.path[1] as number] : undefined) ?? first;
    const column = COLUMN_OF[(isLeg ? issue.path.slice(2) : issue.path).join(".")] ?? null;
    // One message per cell is enough: "x" is neither a number nor above zero.
    if (errors.some((error) => error.line === row.line && error.column === column)) continue;
    const value = column === null ? undefined : row.cells[column];
    errors.push({ line: row.line, column, message: explain(value, issue.message) });
  }
  return errors;
};

function toElement({ cells }: StagedRow): unknown {
  const common = {
    id: cells["leg_ref"],
    category: cells["category"],
    mass: { value: cells["mass"], unit: cells["mass_unit"], quality: cells["mass_quality"] },
    activityDate: cells["activity_date"],
  };
  if (cells["mode"] === "hub") return { kind: "hub", ...common };
  return {
    kind: "transport",
    mode: cells["mode"],
    ...common,
    distance: {
      value: cells["distance"],
      unit: cells["distance_unit"],
      basis: cells["distance_basis"],
      quality: cells["distance_quality"],
    },
  };
}

function explain(value: string | undefined, message: string): string {
  if (value === "") return "is empty";
  if (value !== undefined && /^\d+,\d+$/.test(value))
    return "use a point for decimals, not a comma";
  return message;
}
