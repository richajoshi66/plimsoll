/** Keys and limits as a client meets them. Scopes are tried on every operation in isolation.test.ts. */
import { createApiKey, createUser, type Scope } from "@plimsoll/db";
import { describe, expect, it } from "vitest";

import { shipment } from "../../../packages/db/test/support/db.ts";
import { createApp } from "../src/app.ts";
import {
  type Client,
  logged,
  newClient,
  owner,
  PASSWORD,
  pool,
  read,
  send,
  webhookKey,
} from "./support.ts";

const keyOf = async (client: Client, ...scopes: Scope[]): Promise<string> => {
  const response = await client.call("POST", "/v1/api-keys", { name: "Robot", scopes });
  expect(response.status).toBe(201);
  return (await read<{ token: string }>(response)).token;
};

describe("an API key", () => {
  it("works from creation to revocation, and never appears in a log or a list", async () => {
    const admin = await newClient("admin");
    const token = await keyOf(admin, "shipments:write", "ledger:read");
    expect((await send("POST", "/v1/shipments", { token, body: shipment() })).status).toBe(200);
    expect((await send("GET", "/v1/emissions", { token })).status).toBe(200);
    expect((await send("HEAD", "/v1/emissions", { token })).status).toBe(200);
    const list = await (await admin.call("GET", "/v1/api-keys")).text();
    expect(list).toContain("Robot");
    expect(list + JSON.stringify(logged)).not.toContain(token);
    const { apiKeys } = JSON.parse(list) as { apiKeys: { id: string }[] };
    expect((await admin.call("DELETE", `/v1/api-keys/${apiKeys[0]!.id}`)).status).toBe(204);
    expect((await send("GET", "/v1/emissions", { token })).status).toBe(401);
  });

  it("that is wrong is refused, even beside a good session", async () => {
    const admin = await newClient("admin");
    for (const authorization of ["Bearer plimsoll_wrong", "Bearer", "Basic eDp5", ""]) {
      const response = await admin.call("GET", "/v1/emissions", undefined, { authorization });
      expect(response.status, authorization).toBe(401);
    }
  });

  it("finds nothing at an unknown path", async () => {
    const token = await keyOf(await newClient("admin"), "ledger:read");
    expect((await send("GET", "/v1/nowhere", { token })).status).toBe(404);
  });

  it.each(["analyst", "auditor"] as const)("cannot be made or seen by an %s", async (role) => {
    const client = await newClient(role);
    const body = { name: "x", scopes: ["ledger:read"] };
    expect((await client.call("POST", "/v1/api-keys", body)).status).toBe(403);
    expect((await client.call("GET", "/v1/api-keys")).status).toBe(403);
  });
});

describe("limits", () => {
  const tight = { burst: 2, everySeconds: 60 };
  const statuses = async (call: () => Response | Promise<Response>, times: number) => {
    const all: Response[] = [];
    for (let i = 0; i < times; i += 1) all.push(await call());
    return all;
  };

  it("count per person and per key, and say when to come back", async () => {
    const api = createApp({
      pool,
      webhookKey,
      log: () => undefined,
      limits: { requests: tight, signIn: tight },
    });
    const [one, two] = [await newClient("admin"), await newClient("admin")];
    const get = (headers: Record<string, string>) => () =>
      api.request("/v1/emissions", { headers });
    const answers = await statuses(get({ cookie: one.cookie }), 3);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 429]);
    const last = answers[2]!;
    expect(Number(last.headers.get("retry-after"))).toBeGreaterThan(50);
    expect(await read(last)).toMatchObject({ error: { code: "rate_limited" } });
    expect((await get({ cookie: two.cookie })()).status).toBe(200);
    const key = { name: "x", scopes: ["ledger:read"], expiresInDays: null } as const;
    const { token } = await createApiKey(pool, one.tenant, key, one.userId);
    expect((await get({ authorization: `Bearer ${token}` })()).status).toBe(200);
  });

  it("stop guessing at a password, and do not say whether the address exists", async () => {
    const api = createApp({
      pool,
      webhookKey,
      log: () => undefined,
      limits: { requests: tight, signIn: tight },
    });
    const email = `guessed-${Date.now()}@example.invalid`;
    const { tenant: tenantId } = await newClient();
    await createUser(owner, { email, password: PASSWORD, tenantId, role: "auditor" });
    const attempt = (address: string, password: string) => () =>
      api.request("/v1/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: address, password }),
      });
    for (const address of [email, `nobody-${Date.now()}@example.invalid`]) {
      const answers = await statuses(attempt(address, "wrong"), 3);
      expect(answers.map((answer) => answer.status)).toEqual([401, 401, 429]);
    }
    // Not even the right password, and not in capitals either.
    expect((await attempt(email.toUpperCase(), PASSWORD)()).status).toBe(429);
  });
});
