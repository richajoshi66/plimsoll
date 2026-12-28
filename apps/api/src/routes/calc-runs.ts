import { createRoute, z } from "@hono/zod-openapi";
import { type Pool, readCalcRun, startCalcRun } from "@plimsoll/db";

import { needs } from "../access.ts";
import { type Api, error, fail, json, requireRole } from "../http.ts";
import * as schema from "../schemas.ts";

export function calcRunRoutes(api: Api, pool: Pool): void {
  api.openapi(
    createRoute({
      method: "post",
      path: "/calc-runs",
      operationId: "startCalcRun",
      ...needs("calc-runs:write"),
      summary: "Recalculate a period with the factor sets in use now",
      description:
        "Runs in the background. All changes are published together, so a report sees either " +
        "none or all of them. Legs whose result is the same get no new entry.",
      middleware: [requireRole("admin", "analyst")] as const,
      request: { body: { ...json(schema.Period, "Activity dates"), required: true } },
      responses: {
        202: json(z.object({ id: z.uuid() }), "Started"),
        403: error("The role may not write"),
      },
    }),
    async (c) => {
      const tenantId = c.get("tenantId");
      const id = await startCalcRun(pool, tenantId, c.req.valid("json"), c.get("actor"));
      c.header("Location", `/v1/calc-runs/${id}`);
      return c.json({ id }, 202);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/calc-runs/{id}",
      operationId: "getCalcRun",
      ...needs("ledger:read", "calc-runs:write"),
      summary: "Progress and outcome of a recalculation",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(schema.CalcRun, "The run"),
        404: error("No such run"),
      },
    }),
    async (c) => {
      const run = await readCalcRun(pool, c.get("tenantId"), c.req.valid("param").id);
      if (!run) return fail(c, 404, "not_found", "no such run") as never;
      return c.json(run as z.infer<typeof schema.CalcRun>, 200);
    },
  );
}
