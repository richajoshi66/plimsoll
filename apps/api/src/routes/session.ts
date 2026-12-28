import { createRoute } from "@hono/zod-openapi";
import {
  type Pool,
  readSession,
  type Session as SessionOf,
  signIn,
  signOut,
  tenantName,
} from "@plimsoll/db";
import { deleteCookie, setCookie } from "hono/cookie";

import { type Api, COOKIE, error, fail, json } from "../http.ts";
import { Credentials, Session } from "../schemas.ts";

const ATTRIBUTES = { path: "/", secure: true, httpOnly: true, sameSite: "Lax" } as const;

export function sessionRoutes(api: Api, pool: Pool): void {
  const named = async (session: SessionOf) => ({
    ...session,
    tenantName: await tenantName(pool, session.tenantId),
  });

  api.openapi(
    createRoute({
      method: "post",
      path: "/session",
      summary: "Sign in",
      security: [],
      request: { body: { ...json(Credentials, "Email and password"), required: true } },
      responses: {
        200: json(Session, "Signed in; the session is in a cookie"),
        401: error("Unknown address or wrong password"),
      },
    }),
    async (c) => {
      const { email, password } = c.req.valid("json");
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
      summary: "Who is signed in",
      responses: { 200: json(Session, "The session") },
    }),
    async (c) => c.json(await named(c.get("session")), 200),
  );

  api.openapi(
    createRoute({
      method: "delete",
      path: "/session",
      summary: "Sign out",
      responses: { 204: { description: "Signed out" } },
    }),
    async (c) => {
      await signOut(pool, c.get("sessionToken"));
      deleteCookie(c, COOKIE, ATTRIBUTES);
      return c.body(null, 204);
    },
  );
}
