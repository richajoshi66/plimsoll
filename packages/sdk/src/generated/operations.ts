/** Generated from apps/api/openapi.json by scripts/generate.ts. Do not edit. */

import type { Method, Route } from "../client.ts";
import type { operations } from "./types.ts";

export interface Operations {
  /** Create or correct a shipment, and calculate it. Scope: shipments:write. */
  saveShipment: Method<operations["saveShipment"]>;
  /** The shipments behind a total, largest first. Scope: ledger:read. */
  listShipments: Method<operations["listShipments"]>;
  /** The ledger's history, newest first. Scope: ledger:read. */
  listPublications: Method<operations["listPublications"]>;
  /** Everything behind a shipment's numbers. Scope: ledger:read. */
  getLineage: Method<operations["getLineage"]>;
  /** Totals, now or at an earlier point. Scope: ledger:read. */
  getEmissions: Method<operations["getEmissions"]>;
  /** What changed between two reports, and why. Scope: ledger:read. */
  getChanges: Method<operations["getChanges"]>;
  /** The emission factor sets, with their sources and licences. Scope: ledger:read. */
  listFactorSets: Method<operations["listFactorSets"]>;
  /** Recalculate a period with the factor sets in use now. Scope: calc-runs:write. */
  startCalcRun: Method<operations["startCalcRun"]>;
  /** Progress and outcome of a recalculation. Scope: ledger:read or calc-runs:write. */
  getCalcRun: Method<operations["getCalcRun"]>;
  /** Import shipments from a CSV file. Scope: shipments:write. */
  importFile: Method<operations["importFile"]>;
  /** The imports, newest first. Scope: ledger:read or shipments:write. */
  listImports: Method<operations["listImports"]>;
  /** Progress and outcome of an import. Scope: ledger:read or shipments:write. */
  getImport: Method<operations["getImport"]>;
  /** The rows that were rejected, and why. Scope: ledger:read or shipments:write. */
  listImportErrors: Method<operations["listImportErrors"]>;
}

export const ROUTES: Readonly<Record<keyof Operations, Route>> = {
  saveShipment: { method: "POST", path: "/v1/shipments", query: [], type: "application/json" },
  listShipments: {
    method: "GET",
    path: "/v1/shipments",
    query: ["seq", "as_of", "customer", "lane", "mode", "from", "to", "after", "limit"],
    type: null,
  },
  listPublications: {
    method: "GET",
    path: "/v1/publications",
    query: ["before", "limit"],
    type: null,
  },
  getLineage: {
    method: "GET",
    path: "/v1/shipments/{id}/lineage",
    query: ["seq", "as_of"],
    type: null,
  },
  getEmissions: {
    method: "GET",
    path: "/v1/emissions",
    query: ["seq", "as_of", "group_by", "from", "to"],
    type: null,
  },
  getChanges: {
    method: "GET",
    path: "/v1/emissions/changes",
    query: ["from_seq", "from_as_of", "to_seq", "to_as_of", "limit"],
    type: null,
  },
  listFactorSets: { method: "GET", path: "/v1/factor-sets", query: [], type: null },
  startCalcRun: { method: "POST", path: "/v1/calc-runs", query: [], type: "application/json" },
  getCalcRun: { method: "GET", path: "/v1/calc-runs/{id}", query: [], type: null },
  importFile: { method: "POST", path: "/v1/imports", query: ["file_name"], type: "text/csv" },
  listImports: { method: "GET", path: "/v1/imports", query: ["before", "limit"], type: null },
  getImport: { method: "GET", path: "/v1/imports/{id}", query: [], type: null },
  listImportErrors: {
    method: "GET",
    path: "/v1/imports/{id}/errors",
    query: ["after", "limit"],
    type: null,
  },
};
