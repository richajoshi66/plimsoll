/** What every route shares: the context, the error envelope and the session check. */
import type { OpenAPIHono } from "@hono/zod-openapi";
import { type Actor, LedgerError, type Role, type Session } from "@plimsoll/db";
import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { ErrorBody } from "./schemas.ts";

export interface Env {
  Variables: {
    requestId: string;
    tenantId: string;
    actor: Actor;
    /** Only when a person is signed in. A program has a key and no session. */
    person?: { readonly session: Session; readonly token: string };
  };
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

/** For operations that only a person may use. No key reaches them: see access.ts. */
export function person(c: Context<Env>): NonNullable<Env["Variables"]["person"]> {
  const found = c.get("person");
  if (!found) throw new Error("this operation is open to a key and must not be");
  return found;
}

/** Limits people by their role. What a program may do is in the scopes of its key. */
export const requireRole =
  (...roles: Role[]): MiddlewareHandler<Env> =>
  async (c, next) => {
    const role = c.get("person")?.session.role;
    if (role && !roles.includes(role)) {
      return fail(c, 403, "forbidden", `needs one of these roles: ${roles.join(", ")}`);
    }
    await next();
    return;
  };
