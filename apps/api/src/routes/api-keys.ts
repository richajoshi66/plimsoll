import { createRoute, z } from "@hono/zod-openapi";
import { createApiKey, listApiKeys, type Pool, revokeApiKey } from "@plimsoll/db";

import { type Api, error, fail, json, person, requireRole } from "../http.ts";
import * as schema from "../schemas.ts";

/** For administrators who are signed in. Without `needs`, none of this is open to a key. */
export function apiKeyRoutes(api: Api, pool: Pool): void {
  const middleware = requireRole("admin");

  api.openapi(
    createRoute({
      method: "post",
      path: "/api-keys",
      operationId: "createApiKey",
      summary: "Create an API key; the answer shows it once",
      middleware,
      request: { body: { ...json(schema.NewApiKey, "What it is for"), required: true } },
      responses: {
        201: json(schema.CreatedApiKey, "Created"),
        403: error("Only an administrator may do this"),
      },
    }),
    async (c) => {
      const { userId } = person(c).session;
      return c.json(await createApiKey(pool, c.get("tenantId"), c.req.valid("json"), userId), 201);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/api-keys",
      operationId: "listApiKeys",
      summary: "The API keys, revoked ones included",
      middleware,
      responses: {
        200: json(schema.ApiKeyList, "Newest first"),
        403: error("Only an administrator may do this"),
      },
    }),
    async (c) => {
      const apiKeys = await listApiKeys(pool, c.get("tenantId"));
      return c.json({ apiKeys } as z.infer<typeof schema.ApiKeyList>, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "delete",
      path: "/api-keys/{id}",
      operationId: "revokeApiKey",
      summary: "Revoke an API key, at once and for good",
      middleware,
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        204: { description: "Revoked" },
        403: error("Only an administrator may do this"),
        404: error("No such key"),
      },
    }),
    async (c) => {
      const { userId } = person(c).session;
      const found = await revokeApiKey(pool, c.get("tenantId"), c.req.valid("param").id, userId);
      return found ? c.body(null, 204) : (fail(c, 404, "not_found", "no such key") as never);
    },
  );
}
