/** What every route shares: the context, the error envelope and the session check. */
import type { OpenAPIHono } from "@hono/zod-openapi";
import { LedgerError, type Pool, readSession, type Role, type Session } from "@plimsoll/db";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { ErrorBody } from "./schemas.ts";

export interface Env {
  Variables: { requestId: string; session: Session; sessionToken: string };
}
export type Api = OpenAPIHono<Env>;
export type Log = (event: Record<string, unknown>) => void;

/** `__Host-` makes the browser insist on Secure, on no Domain and on the root path. */
export const COOKIE = "__Host-plimsoll";

export const json = <T>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
export const error = (description: string) => json(ErrorBody, description);

export function fail(
  c: Context<Env>,
  status: ContentfulStatusCode,
  code: string,
  message: string,
  issues?: { path: string; message: string }[],
): Response {
  const requestId = c.get("requestId");
  return c.json({ error: { code, message, requestId, ...(issues && { issues }) } }, status);
}

const LEDGER_STATUS = {
  unknown_publication: 404,
  future_moment: 400,
  duplicate_leg: 400,
} as const satisfies Record<LedgerError["code"], number>;

export const onError =
  (log: Log) =>
  (cause: Error, c: Context<Env>): Response => {
    if (cause instanceof LedgerError) {
      return fail(c, LEDGER_STATUS[cause.code], cause.code, cause.message);
    }
    if (cause instanceof HTTPException) {
      const code = cause.status === 415 ? "unsupported_media_type" : "bad_request";
      return fail(c, cause.status, code, cause.message);
    }
    // The reader gets a reference; the details stay in the log.
    log({ level: "error", requestId: c.get("requestId"), error: cause.stack ?? cause.message });
    return fail(c, 500, "internal_error", "something went wrong on our side");
  };

/** Paths that answer without a session. Everything else under /v1 needs one. */
export const PUBLIC = new Set(["GET /v1/health", "GET /v1/openapi.json", "POST /v1/session"]);

export const requireSession =
  (pool: Pool): MiddlewareHandler<Env> =>
  async (c, next) => {
    if (PUBLIC.has(`${c.req.method} ${c.req.path}`)) {
      await next();
      return;
    }
    const token = getCookie(c, COOKIE);
    const session = token ? await readSession(pool, token) : null;
    if (!token || !session) return fail(c, 401, "unauthenticated", "sign in first");
    c.set("session", session);
    c.set("sessionToken", token);
    await next();
    return;
  };

export const requireRole =
  (...roles: Role[]): MiddlewareHandler<Env> =>
  async (c, next) => {
    if (!roles.includes(c.get("session").role)) {
      return fail(c, 403, "forbidden", `needs one of these roles: ${roles.join(", ")}`);
    }
    await next();
    return;
  };
