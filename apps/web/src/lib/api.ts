/**
 * The only way to data: the public API, with the visitor's own session. The web app has no
 * database access, so whatever isolates tenants in the API isolates them here.
 */
import "server-only";

import type { components, paths } from "@plimsoll/sdk";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

export type Schemas = components["schemas"];

type GetPath = {
  [P in keyof paths]: paths[P] extends { get: { responses: { 200: unknown } } } ? P : never;
}[keyof paths];
type Answer<P extends GetPath> = paths[P] extends {
  get: { responses: { 200: { content: { "application/json": infer Body } } } };
}
  ? Body
  : never;
type Parameters<P extends GetPath> = paths[P] extends { get: { parameters: infer Given } }
  ? Given
  : never;
/** Settings that are not set may be passed as undefined; they are left out of the address. */
type Query<P extends GetPath> =
  Parameters<P> extends { query?: infer Given }
    ? { readonly [Name in keyof Given]?: Given[Name] | undefined }
    : never;
type PathValues<P extends GetPath> =
  Parameters<P> extends { path: infer Given extends Record<string, string> } ? Given : never;

export const COOKIE = "__Host-plimsoll";

export function apiUrl(path: string): URL {
  const base = process.env["PLIMSOLL_API_URL"];
  if (!base) throw new Error("PLIMSOLL_API_URL is not set");
  return new URL(path, base);
}

/** An answer the visitor can do something about, with the API's own words. */
export class RequestRefused extends Error {}

export async function get<P extends GetPath>(
  path: P,
  options: { readonly query?: Query<P>; readonly path?: PathValues<P> } = {},
): Promise<Answer<P>> {
  const values: Record<string, string> = { ...options.path };
  const url = apiUrl(
    path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(values[name] ?? "")),
  );
  const query: Record<string, string | number | null | undefined> = { ...options.query };
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) url.searchParams.set(name, String(value));
  }
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) redirect("/sign-in");
  const response = await fetch(url, {
    headers: { cookie: `${COOKIE}=${token}` },
    cache: "no-store",
  });
  if (response.status === 401) redirect("/sign-in");
  if (response.status === 404) notFound();
  if (response.status === 400) {
    const { error } = (await response.json()) as Schemas["Error"];
    throw new RequestRefused(error.message);
  }
  if (!response.ok) throw new Error(`the API answered ${response.status} to ${path}`);
  return (await response.json()) as Answer<P>;
}

export type Sent<Body> =
  { readonly ok: true; readonly body: Body } | { readonly ok: false; readonly message: string };

/** For server actions. A refusal comes back in the API's own words, to show beside the form. */
export async function send<Body = null>(
  method: "POST" | "DELETE",
  path: string,
  body?: unknown,
): Promise<Sent<Body>> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) redirect("/sign-in");
  const response = await fetch(apiUrl(path), {
    method,
    headers: { cookie: `${COOKIE}=${token}`, "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
    cache: "no-store",
  });
  if (response.status === 401) redirect("/sign-in");
  return outcomeOf(response);
}

async function outcomeOf<Body>(response: Response): Promise<Sent<Body>> {
  const answer = response.status === 204 ? null : ((await response.json()) as unknown);
  if (response.ok) return { ok: true, body: answer as Body };
  const { error } = answer as Schemas["Error"];
  const issue = error.issues?.[0];
  return { ok: false, message: issue ? `${issue.path}: ${issue.message}` : error.message };
}

/** A file of shipments, passed on while it arrives. */
export async function sendFile(
  name: string,
  body: ReadableStream<Uint8Array>,
): Promise<Sent<{ readonly id: string }>> {
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  const url = apiUrl("/v1/imports");
  url.searchParams.set("file_name", name);
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: { cookie: `${COOKIE}=${token}`, "content-type": "text/csv" },
    body,
    duplex: "half",
    cache: "no-store",
  };
  return outcomeOf(await fetch(url, init));
}

/** Once per page, however many parts of it ask. */
export const session = cache(() => get("/v1/session"));
