import { createRoute, z } from "@hono/zod-openapi";
import {
  createWebhook,
  listDeliveries,
  listWebhooks,
  MAX_ENDPOINTS,
  type Pool,
  removeWebhook,
  replayDelivery,
  testWebhook,
} from "@plimsoll/db";

import { type Api, error, fail, json, person, requireRole } from "../http.ts";
import * as schema from "../schemas.ts";
import { secretFor } from "../webhooks.ts";

/** For administrators who are signed in, like API keys. */
export function webhookRoutes(api: Api, pool: Pool, key: Buffer): void {
  const middleware = requireRole("admin");
  const params = z.object({ id: z.uuid() });
  const forbidden = error("Only an administrator may do this");

  api.openapi(
    createRoute({
      method: "post",
      path: "/webhooks",
      operationId: "createWebhook",
      summary: "Send events to an address; the answer shows the signing secret once",
      description:
        "Messages follow the Standard Webhooks specification: the headers webhook-id, " +
        "webhook-timestamp and webhook-signature, and a JSON body with type, timestamp and data. " +
        "A message can arrive more than once and in any order. Its webhook-id stays the same.",
      middleware,
      request: { body: { ...json(schema.NewWebhook, "Where to send what"), required: true } },
      responses: {
        201: json(schema.CreatedWebhook, "Created"),
        403: forbidden,
        409: error("There are too many already"),
      },
    }),
    async (c) => {
      const { userId } = person(c).session;
      const id = await createWebhook(pool, c.get("tenantId"), c.req.valid("json"), userId);
      if (!id) {
        const message = `there are ${MAX_ENDPOINTS} webhooks already; remove one first`;
        return fail(c, 409, "too_many_webhooks", message) as never;
      }
      return c.json({ id, secret: secretFor(key, id) }, 201);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/webhooks",
      operationId: "listWebhooks",
      summary: "Where events are sent",
      middleware,
      responses: { 200: json(schema.WebhookList, "Newest first"), 403: forbidden },
    }),
    async (c) => {
      const webhooks = await listWebhooks(pool, c.get("tenantId"));
      return c.json({ webhooks } as z.infer<typeof schema.WebhookList>, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "delete",
      path: "/webhooks/{id}",
      operationId: "removeWebhook",
      summary: "Stop sending events to an address",
      middleware,
      request: { params },
      responses: {
        204: { description: "Removed" },
        403: forbidden,
        404: error("No such webhook"),
      },
    }),
    async (c) =>
      (await removeWebhook(pool, c.get("tenantId"), c.req.valid("param").id))
        ? c.body(null, 204)
        : (fail(c, 404, "not_found", "no such webhook") as never),
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/webhooks/{id}/test",
      operationId: "testWebhook",
      summary: "Send a test event",
      middleware,
      request: { params },
      responses: {
        202: json(z.object({ id: z.uuid() }), "The delivery"),
        403: forbidden,
        404: error("No such webhook"),
      },
    }),
    async (c) => {
      const id = await testWebhook(pool, c.get("tenantId"), c.req.valid("param").id);
      if (!id) return fail(c, 404, "not_found", "no such webhook") as never;
      return c.json({ id }, 202);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/webhook-deliveries",
      operationId: "listWebhookDeliveries",
      summary: "What was sent, with every attempt",
      middleware,
      request: { query: schema.DeliveriesQuery },
      responses: { 200: json(schema.DeliveryList, "Newest first"), 403: forbidden },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const deliveries = await listDeliveries(pool, c.get("tenantId"), query);
      const next = deliveries.length === query.limit ? (deliveries.at(-1)?.id ?? null) : null;
      return c.json({ deliveries, next } as z.infer<typeof schema.DeliveryList>, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/webhook-deliveries/{id}/replay",
      operationId: "replayWebhookDelivery",
      summary: "Send the same message again",
      middleware,
      request: { params },
      responses: {
        202: json(z.object({ id: z.uuid() }), "It will be sent"),
        403: forbidden,
        404: error("No such delivery"),
        409: error("It is still being delivered, or the webhook was removed"),
      },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const outcome = await replayDelivery(pool, c.get("tenantId"), id);
      if (outcome === "unknown") return fail(c, 404, "not_found", "no such delivery") as never;
      if (outcome === "pending") {
        return fail(c, 409, "still_pending", "this message is still being delivered") as never;
      }
      if (outcome === "removed") {
        return fail(c, 409, "webhook_removed", "the webhook was removed") as never;
      }
      return c.json({ id }, 202);
    },
  );
}
