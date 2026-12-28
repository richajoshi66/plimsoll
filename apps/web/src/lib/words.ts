/** What the API's codes are called on the page. */
import type { Schemas } from "./api.ts";

type Change = Schemas["ChangeReport"]["changes"][number];
type Publication = Schemas["PublicationList"]["publications"][number];

const CAUSES: Record<Change["causes"][number], string> = {
  added: "Leg added",
  removed: "Leg removed",
  activity_corrected: "Shipment data corrected",
  factor_changed: "Emission factor changed",
  method_changed: "Method changed",
  shipment_details_changed: "Customer or route changed",
};
export const causes = (list: Change["causes"]): string =>
  list.map((cause, i) => (i === 0 ? CAUSES[cause] : CAUSES[cause].toLowerCase())).join(" and ");

const REASONS: Record<Publication["reason"], string> = {
  shipment: "Shipment saved",
  recalculation: "Recalculation",
  import: "File import",
};
export const reason = (code: Publication["reason"]): string => REASONS[code];

const IMPORT_STATES: Record<Schemas["Import"]["status"], string> = {
  receiving: "Arriving",
  queued: "Waiting",
  running: "Working on it",
  succeeded: "Finished",
  failed: "Stopped",
};
export const importState = (status: Schemas["Import"]["status"]): string => IMPORT_STATES[status];
export const isOver = (status: Schemas["Import"]["status"]): boolean =>
  status === "succeeded" || status === "failed";

type Scope = Schemas["NewApiKey"]["scopes"][number];
export const SCOPES: readonly (readonly [Scope, string])[] = [
  ["ledger:read", "Read shipments, totals and history"],
  ["shipments:write", "Send shipments and files"],
  ["calc-runs:write", "Recalculate a period"],
];

type Event = Schemas["NewWebhook"]["events"][number];
export const EVENTS: readonly (readonly [Event, string])[] = [
  ["publication.created", "Something was published in the ledger"],
  ["import.finished", "A file import finished"],
  ["calc_run.finished", "A recalculation finished"],
];

const MODES: Record<string, string> = {
  road: "Road",
  rail: "Rail",
  sea: "Sea",
  air: "Air",
  inland_waterway: "Inland waterway",
  hub: "Hub",
};
export const mode = (code: string): string => MODES[code] ?? code;

const BASES: Record<string, string> = {
  sfd: "Shortest feasible distance",
  gcd: "Great-circle distance",
  actual: "Actual distance",
};
export const basis = (code: string): string => BASES[code] ?? code;

/** An edition's id is the start of its factors' ids: `uk-ghg-2026/27_304_3132_14_1`. */
export const editionOf = (factorId: string): string => factorId.split("/")[0] ?? factorId;

const ASSUMPTIONS: Record<string, string> = {
  factor_distance_basis_assumed:
    "The publisher does not say which kind of distance the factor is built on. This is our reading of it.",
  default_distance_adjustment:
    "The distance is of another kind than the factor expects, so a standard adjustment was applied.",
  no_distance_adjustment_available:
    "The distance is of another kind than the factor expects, and no standard adjustment exists. None was applied.",
};
export const assumption = (code: string): string => ASSUMPTIONS[code] ?? code;
