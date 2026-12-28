import { createRoute, z } from "@hono/zod-openapi";
import {
  changes,
  emissions,
  factorSets,
  lineage,
  listPublications,
  listShipments,
  type Pool,
  saveShipment,
  seqAt,
} from "@plimsoll/db";

import { needs } from "../access.ts";
import { type Api, error, fail, json, requireRole } from "../http.ts";
import * as schema from "../schemas.ts";

export function ledgerRoutes(api: Api, pool: Pool): void {
  /** A moment becomes a number once, so everything in one answer reads the same state. */
  const resolve = async (
    tenantId: string,
    seq: number | undefined,
    asOf: string | undefined,
  ): Promise<number | "latest"> => seq ?? (asOf ? await seqAt(pool, tenantId, asOf) : "latest");

  api.openapi(
    createRoute({
      method: "post",
      path: "/shipments",
      operationId: "saveShipment",
      ...needs("shipments:write"),
      summary: "Create or correct a shipment, and calculate it",
      description:
        "Send the whole shipment. The same content again changes nothing, so a retry is safe. " +
        "A leg that is no longer listed is removed from the current totals.",
      middleware: [requireRole("admin", "analyst")] as const,
      request: { body: { ...json(schema.ShipmentInput, "The shipment"), required: true } },
      responses: {
        200: json(schema.SavedShipment, "Saved"),
        400: error("Not a valid shipment"),
        403: error("The role may not write"),
      },
    }),
    async (c) => {
      const tenantId = c.get("tenantId");
      return c.json(await saveShipment(pool, tenantId, c.req.valid("json"), c.get("actor")), 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/shipments",
      operationId: "listShipments",
      ...needs("ledger:read"),
      summary: "The shipments behind a total, largest first",
      description:
        "With a filter on mode or date, a shipment shows only the legs that match, so the rows " +
        "add up to the group of the emissions report with the same filter.",
      request: { query: schema.ShipmentsQuery },
      responses: {
        200: json(schema.ShipmentList, "One page"),
        404: error("No such publication"),
      },
    }),
    async (c) => {
      const tenantId = c.get("tenantId");
      const { seq, as_of, limit, ...filters } = c.req.valid("query");
      const at = await resolve(tenantId, seq, as_of);
      const given = Object.fromEntries(
        Object.entries(filters).filter(([, value]) => value !== undefined),
      );
      const { next, ...page } = await listShipments(pool, tenantId, { ...given, seq: at, limit });
      const cursor = next && `${next.ttwCo2eKg}~${next.id}`;
      return c.json({ ...page, next: cursor } as z.infer<typeof schema.ShipmentList>, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/publications",
      operationId: "listPublications",
      ...needs("ledger:read"),
      summary: "The ledger's history, newest first",
      request: { query: schema.PublicationsQuery },
      responses: { 200: json(schema.PublicationList, "One page") },
    }),
    async (c) => {
      const tenantId = c.get("tenantId");
      const { before, limit } = c.req.valid("query");
      const publications = await listPublications(pool, tenantId, {
        limit,
        ...(before !== undefined && { before }),
      });
      const next = publications.length === limit ? (publications.at(-1)?.seq ?? null) : null;
      return c.json({ publications, next } as z.infer<typeof schema.PublicationList>, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/shipments/{id}/lineage",
      operationId: "getLineage",
      ...needs("ledger:read"),
      summary: "Everything behind a shipment's numbers",
      request: { params: z.object({ id: z.uuid() }), query: schema.LineageQuery },
      responses: {
        200: json(schema.Lineage, "Inputs, method, factors and sources for each leg"),
        404: error("No such shipment at that point"),
      },
    }),
    async (c) => {
      const tenantId = c.get("tenantId");
      const { seq, as_of } = c.req.valid("query");
      const at = await resolve(tenantId, seq, as_of);
      const found = await lineage(pool, tenantId, c.req.valid("param").id, at);
      if (!found) return fail(c, 404, "not_found", "no such shipment") as never;
      return c.json(found as z.infer<typeof schema.Lineage>, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/emissions",
      operationId: "getEmissions",
      ...needs("ledger:read"),
      summary: "Totals, now or at an earlier point",
      request: { query: schema.EmissionsQuery },
      responses: {
        200: json(schema.EmissionsReport, "Totals and groups"),
        404: error("No such publication"),
      },
    }),
    async (c) => {
      const tenantId = c.get("tenantId");
      const { seq, as_of, group_by: groupBy, from, to } = c.req.valid("query");
      const at = await resolve(tenantId, seq, as_of);
      const report = await emissions(pool, tenantId, {
        seq: at,
        groupBy,
        ...(from && { from }),
        ...(to && { to }),
      });
      return c.json(report as z.infer<typeof schema.EmissionsReport>, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/emissions/changes",
      operationId: "getChanges",
      ...needs("ledger:read"),
      summary: "What changed between two reports, and why",
      request: { query: schema.ChangesQuery },
      responses: {
        200: json(schema.ChangeReport, "The changed legs, largest difference first"),
        404: error("No such publication"),
      },
    }),
    async (c) => {
      const tenantId = c.get("tenantId");
      const q = c.req.valid("query");
      const from = await resolve(tenantId, q.from_seq, q.from_as_of);
      const to = await resolve(tenantId, q.to_seq, q.to_as_of);
      const report = await changes(pool, tenantId, from, to, q.limit);
      return c.json(report as z.infer<typeof schema.ChangeReport>, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/factor-sets",
      operationId: "listFactorSets",
      ...needs("ledger:read"),
      summary: "The emission factor sets, with their sources and licences",
      responses: { 200: json(schema.FactorSets, "All sets, replaced ones included") },
    }),
    async (c) => c.json({ factorSets: await factorSets(pool) }, 200),
  );
}
