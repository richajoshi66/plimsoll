/** The HTTP API. It holds no SQL: everything about the ledger is in @plimsoll/db. */
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ping, type Pool } from "@plimsoll/db";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";

import { LIMITS, type Limits, requireAccess } from "./access.ts";
import { type Api, COOKIE, type Env, fail, json, type Log, onError } from "./http.ts";
import { apiKeyRoutes } from "./routes/api-keys.ts";
import { calcRunRoutes } from "./routes/calc-runs.ts";
import { importRoutes } from "./routes/imports.ts";
import { ledgerRoutes } from "./routes/ledger.ts";
import { sessionRoutes } from "./routes/session.ts";
import { webhookRoutes } from "./routes/webhooks.ts";

const MAX_BODY = 1024 * 1024;
const MAX_IMPORT = 200 * 1024 * 1024;

const DOCUMENT = {
  openapi: "3.1.0",
  info: {
    title: "Plimsoll",
    version: "1",
    description:
      "An auditable freight emissions ledger. The method is aligned with ISO 14083 through the " +
      "GLEC Framework; it is not certified. People use a session cookie, programs an API key as a " +
      "bearer token. Too many requests get status 429 with a Retry-After header in seconds.",
  },
  security: [{ session: [] }],
};

export interface AppOptions {
  readonly pool: Pool;
  readonly log: Log;
  /** 32 bytes from which the signing secrets of webhooks are derived. */
  readonly webhookKey: Buffer;
  readonly maxImportBytes?: number;
  readonly limits?: Limits;
}

export function createApp({
  pool,
  log,
  webhookKey,
  maxImportBytes = MAX_IMPORT,
  limits = LIMITS,
}: AppOptions): Api {
  const api: Api = new OpenAPIHono<Env>({
    defaultHook: (result, c) => {
      if (result.success) return undefined;
      const issues = result.error.issues.map(({ path, message }) => ({
        path: path.map(String).join("."),
        message,
      }));
      return fail(c, 400, "invalid_request", "the request is not valid", issues);
    },
  }).basePath("/v1");

  api.use("*", requestId());
  api.use("*", secureHeaders());
  api.use("*", async (c, next) => {
    const start = performance.now();
    await next();
    c.header("Cache-Control", "no-store");
    // The path, not the query or body: those can hold customers' data.
    log({
      level: "info",
      requestId: c.get("requestId"),
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Math.round(performance.now() - start),
    });
  });
  const limit: MiddlewareHandler<Env> = bodyLimit({
    maxSize: MAX_BODY,
    onError: (c: Context<Env>) => fail(c, 413, "too_large", "the request is larger than 1 MiB"),
  });
  // An import is read as a stream and counts its own bytes.
  const limitBody: MiddlewareHandler<Env> = (c, next) =>
    c.req.path === "/v1/imports" ? next() : limit(c, next);
  api.use("*", limitBody);
  api.use(
    "*",
    requireAccess(pool, limits, () => document(api)),
  );
  api.onError(onError(log));

  api.openAPIRegistry.registerComponent("securitySchemes", "session", {
    type: "apiKey",
    in: "cookie",
    name: COOKIE,
  });
  api.openAPIRegistry.registerComponent("securitySchemes", "apiKey", {
    type: "http",
    scheme: "bearer",
    description: "An API key. The scope that an operation needs is listed with it.",
  });
  api.openapi(
    createRoute({
      method: "get",
      path: "/health",
      operationId: "getHealth",
      summary: "Whether the API and its database answer",
      security: [],
      responses: { 200: json(z.object({ status: z.literal("ok") }), "Both answer") },
    }),
    async (c) => {
      await ping(pool);
      return c.json({ status: "ok" as const }, 200);
    },
  );
  sessionRoutes(api, pool, limits.signIn);
  apiKeyRoutes(api, pool);
  webhookRoutes(api, pool, webhookKey);
  ledgerRoutes(api, pool);
  calcRunRoutes(api, pool);
  importRoutes(api, pool, maxImportBytes);
  api.doc31("/openapi.json", DOCUMENT);
  api.notFound((c: Context<Env>) => fail(c, 404, "not_found", "no such path"));
  return api;
}

/** The contract, for the committed copy and the tests. */
export const document = (api: Api) => api.getOpenAPI31Document(DOCUMENT);
