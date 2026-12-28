import { createUser, type Role } from "@plimsoll/db";

import { newTenant, pools } from "../../../packages/db/test/support/db.ts";
import { createApp } from "../src/app.ts";

const { app: pool, owner, admin } = pools();
export { admin, owner, pool };

/** Everything the API logged in this test file. */
export const logged: Record<string, unknown>[] = [];
export const api = createApp({ pool, log: (event) => logged.push(event) });

export const PASSWORD = "correct horse battery";

export interface Client {
  readonly tenant: string;
  readonly family: string;
  readonly email: string;
  readonly cookie: string;
  readonly call: (method: string, path: string, body?: unknown) => Promise<Response>;
}

export const send = (
  method: string,
  path: string,
  { body, cookie }: { body?: unknown; cookie?: string } = {},
): Promise<Response> =>
  Promise.resolve(
    api.request(path, {
      method,
      headers: {
        ...(cookie && { cookie }),
        ...(body !== undefined && { "content-type": "application/json" }),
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
  await createUser(owner, { email, password: PASSWORD, tenantId: tenant, role });
  const response = await send("POST", "/v1/session", { body: { email, password: PASSWORD } });
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  const call: Client["call"] = (method, path, body) => send(method, path, { body, cookie });
  return { tenant, family, email, cookie, call };
}

export const read = async <T = Record<string, unknown>>(response: Response): Promise<T> =>
  (await response.json()) as T;
