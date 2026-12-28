/**
 * Every operation in the OpenAPI document, tried by the wrong people. The list comes from the
 * document, so a new endpoint is covered, or fails here until it is.
 */
import { createApiKey, createImport, type Scope, SCOPES, withTenant } from "@plimsoll/db";
import { describe, expect, it } from "vitest";

import { leg, shipment } from "../../../packages/db/test/support/db.ts";
import { document } from "../src/app.ts";
import { PUBLIC } from "../src/access.ts";
import { api, newClient, owner, pool, read, send } from "./support.ts";

type Operation = {
  method: string;
  path: string;
  hasBody: boolean;
  /** The scopes that open it to an API key. */
  scopes: string[];
};
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

const operations: Operation[] = Object.entries(document(api).paths ?? {}).flatMap(([path, item]) =>
  METHODS.flatMap((method) => {
    const operation = item[method];
    if (!operation) return [];
    const hasBody = operation.requestBody !== undefined;
    const scopes = (operation.security ?? []).flatMap((way) => way["apiKey"] ?? []);
    return [{ method: method.toUpperCase(), path, hasBody, scopes }];
  }),
);
const named = operations.map((operation) => [`${operation.method} ${operation.path}`, operation]);
/** Query strings for operations that cannot be called without one. */
const QUERY: Record<string, string> = { "GET /v1/emissions/changes": "?from_seq=0" };
/** Bodies for operations that take one. A new write must add its own. */
const BODY: Record<string, unknown> = {
  "POST /v1/session": { email: "nobody@example.invalid", password: "x" },
  "POST /v1/shipments": shipment({ legs: [leg("1", "1")] }),
  "POST /v1/imports": "no,columns\n1,2\n",
  "POST /v1/calc-runs": { from: "2025-01-01", to: "2026-01-01" },
  "POST /v1/webhooks": { url: "https://example.com/x", events: ["import.finished"] },
  "POST /v1/api-keys": { name: "test", scopes: ["ledger:read"] },
};

const MARK = "BELONGS-TO-A";
const secret = shipment({
  externalId: MARK,
  customer: { externalId: MARK, name: MARK },
  origin: MARK,
});

describe("without a session", () => {
  it("only the listed operations are public", () => {
    expect(operations.length).toBeGreaterThanOrEqual(26);
  });

  it.each(named as [string, Operation][])("%s", async (name, { method, path, hasBody }) => {
    const target = path.replace(/\{\w+\}/g, crypto.randomUUID()) + (QUERY[name] ?? "");
    const response = await send(method, target, hasBody ? { body: BODY[name] } : {});
    if (PUBLIC.has(name) && name !== "POST /v1/session") expect(response.status).toBe(200);
    else expect(response.status).toBe(401);
    const forged = await send(method, target, {
      cookie: "__Host-plimsoll=forged",
      ...(hasBody && { body: BODY[name] }),
    });
    expect(forged.status).toBe(response.status);
  });
});

describe("with another tenant's session", () => {
  it.each(named as [string, Operation][])(
    "%s shows nothing of tenant A and changes nothing of it",
    async (name, { method, path, hasBody }) => {
      const [a, b] = await Promise.all([newClient("admin"), newClient("admin")]);
      const { id } = await read<{ id: string }>(await a.call("POST", "/v1/shipments", secret));
      const run = await read<{ id: string }>(
        await a.call("POST", "/v1/calc-runs", BODY["POST /v1/calc-runs"]),
      );
      const file = await createImport(pool, a.tenant, MARK);
      const key = await read<{ id: string }>(
        await a.call("POST", "/v1/api-keys", { name: MARK, scopes: ["ledger:read"] }),
      );
      const url = `https://example.com/${MARK}`;
      const hook = await read<{ id: string }>(
        await a.call("POST", "/v1/webhooks", { url, events: ["import.finished"] }),
      );
      const sent = await read<{ id: string }>(await a.call("POST", `/v1/webhooks/${hook.id}/test`));
      // As if it had failed for good: only then can it be sent again.
      await withTenant(pool, a.tenant, (tx) =>
        tx.query("UPDATE webhook_deliveries SET status = 'failed'"),
      );
      await owner.query("DELETE FROM jobs WHERE subject_id = $1", [sent.id]);
      const [, own = id] =
        [
          ["/v1/calc-runs", run.id] as const,
          ["/v1/imports", file] as const,
          ["/v1/api-keys", key.id] as const,
          ["/v1/webhooks", hook.id] as const,
          ["/v1/webhook-deliveries", sent.id] as const,
        ].find(([start]) => path.startsWith(`${start}/`)) ?? [];
      const before = await read(await a.call("GET", "/v1/emissions"));
      if (hasBody) expect(BODY, "add a body for this operation").toHaveProperty([name]);

      const target = (value: string): string =>
        path.replace(/\{\w+\}/g, value) + (QUERY[name] ?? "");
      const response = await b.call(method, target(own), BODY[name]);
      const text = await response.text();
      expect(response.status).toBeLessThan(500);
      expect(text).not.toContain(MARK);
      if (path.includes("{")) {
        // "Not yours" and "does not exist" must look the same.
        const unknown = await b.call(method, target(crypto.randomUUID()), BODY[name]);
        expect(response.status).toBe(404);
        const strip = (body: string): string => body.replace(/"requestId":"[^"]*"/, "");
        expect(strip(text)).toBe(strip(await unknown.text()));
      }
      expect(await read(await a.call("GET", "/v1/emissions"))).toEqual(before);
      if (path.includes("{")) {
        // Afterwards, because it may delete: the identifier must be a real one of A's that B left
        // alone, or the check above would prove nothing.
        const { apiKeys } = await read<{ apiKeys: { revokedAt: string | null }[] }>(
          await a.call("GET", "/v1/api-keys"),
        );
        expect(apiKeys[0]?.revokedAt).toBeNull();
        expect((await a.call(method, target(own), BODY[name])).status).toBeLessThan(300);
      }
    },
  );

  it("a shipment with the same reference is a different shipment", async () => {
    const [a, b] = await Promise.all([newClient(), newClient()]);
    const first = await read<{ id: string }>(await a.call("POST", "/v1/shipments", secret));
    const second = await read<{ id: string }>(await b.call("POST", "/v1/shipments", secret));
    expect(second.id).not.toBe(first.id);
    expect((await a.call("GET", `/v1/shipments/${second.id}/lineage`)).status).toBe(404);
  });
});

describe("with an API key", () => {
  it.each(named as [string, Operation][])(
    "%s opens for the scopes in the document and for no others",
    async (name, { method, path, hasBody, scopes }) => {
      if (PUBLIC.has(name)) return;
      const admin = await newClient("admin");
      const target = path.replace(/\{\w+\}/g, crypto.randomUUID()) + (QUERY[name] ?? "");
      const statusWith = async (granted: readonly Scope[]): Promise<number> => {
        const key = { name: "test", scopes: granted, expiresInDays: null };
        const { token } = await createApiKey(pool, admin.tenant, key, admin.userId);
        return (await send(method, target, { token, ...(hasBody && { body: BODY[name] }) })).status;
      };
      const others = SCOPES.filter((scope) => !scopes.includes(scope));
      if (others.length > 0) expect(await statusWith(others)).toBe(403);
      for (const scope of SCOPES.filter((each) => scopes.includes(each))) {
        expect([401, 403]).not.toContain(await statusWith([scope]));
      }
    },
  );

  it("can manage neither keys nor webhooks, whatever its scopes", () => {
    const closed = operations.filter(
      (o) => o.scopes.length === 0 && !PUBLIC.has(`${o.method} ${o.path}`),
    );
    expect(closed.map((o) => `${o.method} ${o.path}`).sort()).toEqual([
      "DELETE /v1/api-keys/{id}",
      "DELETE /v1/session",
      "DELETE /v1/webhooks/{id}",
      "GET /v1/api-keys",
      "GET /v1/session",
      "GET /v1/webhook-deliveries",
      "GET /v1/webhooks",
      "POST /v1/api-keys",
      "POST /v1/webhook-deliveries/{id}/replay",
      "POST /v1/webhooks",
      "POST /v1/webhooks/{id}/test",
    ]);
  });
});
