/**
 * Every operation in the OpenAPI document, tried by the wrong people. The list comes from the
 * document, so a new endpoint is covered, or fails here until it is.
 */
import { createImport } from "@plimsoll/db";
import { describe, expect, it } from "vitest";

import { leg, shipment } from "../../../packages/db/test/support/db.ts";
import { document } from "../src/app.ts";
import { PUBLIC } from "../src/http.ts";
import { api, newClient, pool, read, send } from "./support.ts";

type Operation = { method: string; path: string; hasBody: boolean };
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

const operations: Operation[] = Object.entries(document(api).paths ?? {}).flatMap(([path, item]) =>
  METHODS.flatMap((method) => {
    const operation = item[method];
    return operation
      ? [{ method: method.toUpperCase(), path, hasBody: operation.requestBody !== undefined }]
      : [];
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
};

const MARK = "BELONGS-TO-A";
const secret = shipment({
  externalId: MARK,
  customer: { externalId: MARK, name: MARK },
  origin: MARK,
});

describe("without a session", () => {
  it("only the listed operations are public", () => {
    expect(operations.length).toBeGreaterThanOrEqual(15);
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
      const [a, b] = await Promise.all([newClient(), newClient("admin")]);
      const { id } = await read<{ id: string }>(await a.call("POST", "/v1/shipments", secret));
      const run = await read<{ id: string }>(
        await a.call("POST", "/v1/calc-runs", BODY["POST /v1/calc-runs"]),
      );
      const file = await createImport(pool, a.tenant, MARK);
      const own = path.startsWith("/v1/calc-runs")
        ? run.id
        : path.startsWith("/v1/imports")
          ? file
          : id;
      if (path.includes("{")) {
        // The identifier must be a real one of A's, or the check below would prove nothing.
        expect((await a.call(method, path.replace(/\{\w+\}/g, own))).status).toBe(200);
      }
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
