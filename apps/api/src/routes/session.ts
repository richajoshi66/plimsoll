import { createHash } from "node:crypto";

import { createRoute } from "@hono/zod-openapi";
import {
  type Limit,
  type Pool,
  readSession,
  type Session as SessionOf,
  signIn,
  signOut,
  tenantName,
} from "@plimsoll/db";
import { deleteCookie, setCookie } from "hono/cookie";

import { overLimit } from "../access.ts";
import { type Api, COOKIE, error, fail, json, person } from "../http.ts";
import { Credentials, Session } from "../schemas.ts";

const ATTRIBUTES = { path: "/", secure: true, httpOnly: true, sameSite: "Lax" } as const;

export function sessionRoutes(api: Api, pool: Pool, limit: Limit): void {
  const named = async (session: SessionOf) => ({
    ...session,
    tenantName: await tenantName(pool, session.tenantId),
  });

  api.openapi(
    createRoute({
      method: "post",
      path: "/session",
      operationId: "signIn",
      summary: "Sign in",
      security: [],
      request: { body: { ...json(Credentials, "Email and password"), required: true } },
      responses: {
        200: json(Session, "Signed in; the session is in a cookie"),
        401: error("Unknown address or wrong password"),
        429: error("Too many attempts for this address"),
      },
    }),
    async (c) => {
      const { email, password } = c.req.valid("json");
      // Counted before the password is checked, and for unknown addresses too, so that the limit
      // tells nobody which addresses exist. The address itself is not kept.
      const bucket = createHash("sha256").update(email.toLowerCase()).digest("base64url");
      const refusal = await overLimit(c, pool, `sign-in:${bucket}`, limit);
      if (refusal) return refusal as never;
      const token = await signIn(pool, email, password);
      const session = token && (await readSession(pool, token));
      if (!token || !session) {
        return fail(c, 401, "invalid_credentials", "unknown address or wrong password") as never;
      }
      setCookie(c, COOKIE, token, ATTRIBUTES);
      return c.json(await named(session), 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/session",
      operationId: "getSession",
      summary: "Who is signed in",
      responses: { 200: json(Session, "The session") },
    }),
    async (c) => c.json(await named(person(c).session), 200),
  );

  api.openapi(
    createRoute({
      method: "delete",
      path: "/session",
      operationId: "signOut",
      summary: "Sign out",
      responses: { 204: { description: "Signed out" } },
    }),
    async (c) => {
      await signOut(pool, person(c).token);
      deleteCookie(c, COOKIE, ATTRIBUTES);
      return c.body(null, 204);
    },
  );
}
