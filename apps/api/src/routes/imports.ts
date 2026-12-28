import { createRoute, z } from "@hono/zod-openapi";
import {
  createImport,
  failImport,
  finishUpload,
  listImports,
  type Pool,
  readImport,
  readImportErrors,
  stageRows,
} from "@plimsoll/db";

import { needs } from "../access.ts";
import { type Api, error, fail, json, requireRole } from "../http.ts";
import { COLUMNS, ImportFileError, readCsv } from "../imports/csv.ts";
import * as schema from "../schemas.ts";

export function importRoutes(api: Api, pool: Pool, maxBytes: number): void {
  api.openapi(
    createRoute({
      method: "post",
      path: "/imports",
      operationId: "importFile",
      ...needs("shipments:write"),
      summary: "Import shipments from a CSV file",
      description:
        "One row per leg, UTF-8, separated by commas, semicolons or tabs. Columns, in any order: " +
        `${COLUMNS.join(", ")}. Use the mode "hub" for a hub operation and leave its distance ` +
        "columns empty. The import runs in the background. A shipment with a faulty row is " +
        "rejected as a whole and listed with its lines; the others are saved. Importing the same " +
        "file again changes nothing.",
      middleware: [requireRole("admin", "analyst")] as const,
      request: {
        query: schema.ImportQuery,
        body: { required: true, content: { "text/csv": { schema: z.string() } } },
      },
      responses: {
        202: json(z.object({ id: z.uuid() }), "Received"),
        400: error("The file cannot be used"),
        403: error("The role may not write"),
        415: error("Not CSV"),
      },
    }),
    async (c) => {
      if (!/^text\/csv\b/i.test(c.req.header("content-type") ?? "")) {
        return fail(c, 415, "unsupported_media_type", "send the file as text/csv") as never;
      }
      const tenantId = c.get("tenantId");
      const id = await createImport(pool, tenantId, c.req.valid("query").file_name, c.get("actor"));
      try {
        const body = c.req.raw.body ?? new Blob([]).stream();
        const file = await readCsv(body, maxBytes, (rows) => stageRows(pool, tenantId, id, rows));
        await finishUpload(pool, tenantId, id, file);
      } catch (cause) {
        const known = cause instanceof ImportFileError;
        await failImport(pool, tenantId, id, known ? cause.message : "the upload was interrupted");
        if (known) return fail(c, 400, "invalid_file", cause.message) as never;
        throw cause;
      }
      c.header("Location", `/v1/imports/${id}`);
      return c.json({ id }, 202);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/imports",
      operationId: "listImports",
      ...needs("ledger:read", "shipments:write"),
      summary: "The imports, newest first",
      request: { query: schema.ImportsQuery },
      responses: { 200: json(schema.ImportList, "One page") },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const imports = await listImports(pool, c.get("tenantId"), query);
      const next = imports.length === query.limit ? (imports.at(-1)?.id ?? null) : null;
      return c.json({ imports, next } as z.infer<typeof schema.ImportList>, 200);
    },
  );

  const params = z.object({ id: z.uuid() });
  api.openapi(
    createRoute({
      method: "get",
      path: "/imports/{id}",
      operationId: "getImport",
      ...needs("ledger:read", "shipments:write"),
      summary: "Progress and outcome of an import",
      request: { params },
      responses: { 200: json(schema.Import, "The import"), 404: error("No such import") },
    }),
    async (c) => {
      const found = await readImport(pool, c.get("tenantId"), c.req.valid("param").id);
      if (!found) return fail(c, 404, "not_found", "no such import") as never;
      return c.json(found as z.infer<typeof schema.Import>, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/imports/{id}/errors",
      operationId: "listImportErrors",
      ...needs("ledger:read", "shipments:write"),
      summary: "The rows that were rejected, and why",
      request: { params, query: schema.ImportErrorsQuery },
      responses: { 200: json(schema.ImportErrors, "Errors"), 404: error("No such import") },
    }),
    async (c) => {
      const tenantId = c.get("tenantId");
      const { id } = c.req.valid("param");
      const { after, limit } = c.req.valid("query");
      if (!(await readImport(pool, tenantId, id))) {
        return fail(c, 404, "not_found", "no such import") as never;
      }
      const errors = await readImportErrors(pool, tenantId, id, after, limit);
      const next = errors.length === limit ? (errors.at(-1)?.n ?? null) : null;
      return c.json({ errors, next }, 200);
    },
  );
}
