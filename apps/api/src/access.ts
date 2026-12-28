/** Who may call what, and how often. */
import {
  type Limit,
  type Pool,
  readApiKey,
  readSession,
  type Scope,
  takeToken,
} from "@plimsoll/db";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";

import { COOKIE, type Env, fail } from "./http.ts";

/** Paths that answer without a session or key. Everything else under /v1 needs one. */
export const PUBLIC = new Set(["GET /v1/health", "GET /v1/openapi.json", "POST /v1/session"]);

export interface Limits {
  /** Per person and per key. */
  readonly requests: Limit;
  /** Per email address. */
  readonly signIn: Limit;
}
export const LIMITS: Limits = {
  requests: { burst: 100, everySeconds: 0.05 },
  signIn: { burst: 10, everySeconds: 60 },
};

/**
 * Opens an operation to keys that have one of these scopes. An operation without this is for
 * people only. It is written into the OpenAPI document, and the check below reads it from there,
 * so the document cannot say something else than the API does.
 */
export const needs = (...scopes: Scope[]) => ({
  security: [{ session: [] }, ...scopes.map((scope) => ({ apiKey: [scope] }))],
});

interface Operation {
  readonly security?: readonly Readonly<Record<string, readonly string[]>>[] | undefined;
}
export interface Document {
  readonly paths?: Readonly<Record<string, object>> | undefined;
}

/** Finds the scopes that open an operation to a key; null when there is no such operation. */
export function scopeFinder(document: Document) {
  const operations = Object.entries(document.paths ?? {}).flatMap(([path, item]) => {
    const pattern = new RegExp(`^${path.replace(/\{\w+\}/g, "[^/]+")}$`);
    return Object.entries(item).map(([method, operation]) => ({
      method: method.toUpperCase(),
      pattern,
      scopes: ((operation as Operation).security ?? []).flatMap((way) => way["apiKey"] ?? []),
    }));
  });
  return (method: string, path: string): readonly string[] | null => {
    const asked = method === "HEAD" ? "GET" : method;
    return operations.find((o) => o.method === asked && o.pattern.test(path))?.scopes ?? null;
  };
}

/** The refusal when the bucket is empty, or null. */
export async function overLimit(
  c: Context<Env>,
  pool: Pool,
  bucket: string,
  limit: Limit,
): Promise<Response | null> {
  const wait = await takeToken(pool, bucket, limit);
  if (wait === 0) return null;
  const seconds = Math.ceil(wait);
  c.header("Retry-After", String(seconds));
  return fail(c, 429, "rate_limited", `too many requests; try again in ${seconds} s`);
}

export function requireAccess(
  pool: Pool,
  limits: Limits,
  document: () => Document,
): MiddlewareHandler<Env> {
  let scopesOf: ReturnType<typeof scopeFinder> | undefined;
  return async (c, next) => {
    if (PUBLIC.has(`${c.req.method} ${c.req.path}`)) {
      await next();
      return;
    }
    let bucket: string;
    const authorization = c.req.header("authorization");
    if (authorization !== undefined) {
      // A key that is sent decides alone. Falling back to a cookie would hide that it is wrong.
      const token = /^Bearer (\S+)$/i.exec(authorization)?.[1];
      const key = token ? await readApiKey(pool, token) : null;
      if (!key) return fail(c, 401, "unauthenticated", "this API key is not valid");
      scopesOf ??= scopeFinder(document());
      const scopes = scopesOf(c.req.method, c.req.path);
      if (!scopes) return fail(c, 404, "not_found", "no such path");
      if (scopes.length === 0) {
        return fail(c, 403, "forbidden", "a person has to do this; no API key can");
      }
      if (!key.scopes.some((scope) => scopes.includes(scope))) {
        return fail(c, 403, "forbidden", `the API key needs this scope: ${scopes.join(" or ")}`);
      }
      c.set("tenantId", key.tenantId);
      c.set("actor", { userId: null, keyId: key.id });
      bucket = `key:${key.id}`;
    } else {
      const token = getCookie(c, COOKIE);
      const session = token ? await readSession(pool, token) : null;
      if (!token || !session) {
        return fail(c, 401, "unauthenticated", "sign in or send an API key");
      }
      c.set("tenantId", session.tenantId);
      c.set("actor", { userId: session.userId, keyId: null });
      c.set("person", { session, token });
      bucket = `user:${session.userId}`;
    }
    const refusal = await overLimit(c, pool, bucket, limits.requests);
    if (refusal) return refusal;
    await next();
    return;
  };
}
