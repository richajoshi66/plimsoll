import { randomBytes } from "node:crypto";

import { createUser, type Role } from "@plimsoll/db";

import { newTenant, pools } from "../../../packages/db/test/support/db.ts";
import { createApp } from "../src/app.ts";

const { app: pool, owner, admin } = pools();
export { admin, owner, pool };

/** Everything the API logged in this test file. */
export const logged: Record<string, unknown>[] = [];
export const webhookKey = randomBytes(32);
export const api = createApp({ pool, webhookKey, log: (event) => logged.push(event) });

export const PASSWORD = "correct horse battery";

export interface Client {
  readonly tenant: string;
  readonly family: string;
  readonly email: string;
  readonly userId: string;
  readonly cookie: string;
  readonly call: (
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => Promise<Response>;
}

export const send = (
  method: string,
  path: string,
  {
    body,
    cookie,
    token,
    headers,
  }: {
    body?: unknown;
    cookie?: string;
    token?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<Response> =>
  Promise.resolve(
    api.request(path, {
      method,
      headers: {
        ...(cookie && { cookie }),
        ...(token && { authorization: `Bearer ${token}` }),
        ...(body !== undefined && { "content-type": "application/json" }),
        ...headers,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
  );

let people = 0;
/** A signed-in user of a tenant of their own. */
export async function newClient(role: Role = "analyst"): Promise<Client> {
  const { tenant, family } = await newTenant(owner);
  people += 1;
  const email = `api-${process.pid}-${Date.now()}-${people}@example.invalid`;
  const userId = await createUser(owner, { email, password: PASSWORD, tenantId: tenant, role });
  const response = await send("POST", "/v1/session", { body: { email, password: PASSWORD } });
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  const call: Client["call"] = (method, path, body, headers) =>
    send(method, path, { body, cookie, ...(headers && { headers }) });
  return { tenant, family, email, userId, cookie, call };
}

export const read = async <T = Record<string, unknown>>(response: Response): Promise<T> =>
  (await response.json()) as T;
