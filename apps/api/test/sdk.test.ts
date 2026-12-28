/** The generated client against the real API, as a customer's program would use the two. */
import { createApiKey, runNextJob, type Scope } from "@plimsoll/db";
import { createClient, pages, verifyWebhook } from "@plimsoll/sdk";
import { describe, expect, it } from "vitest";

import { leg, shipment } from "../../../packages/db/test/support/db.ts";
import { COLUMNS } from "../src/imports/csv.ts";
import { HANDLERS } from "../src/jobs.ts";
import { secretFor, signedHeaders } from "../src/webhooks.ts";
import { api, newClient, pool, webhookKey } from "./support.ts";

async function newProgram(...scopes: Scope[]) {
  const { tenant, userId } = await newClient("admin");
  const { token } = await createApiKey(
    pool,
    tenant,
    { name: "x", scopes, expiresInDays: 1 },
    userId,
  );
  return createClient({
    baseUrl: "http://ledger.example",
    apiKey: token,
    fetch: (url, init) => Promise.resolve(api.request(url, init)),
  });
}

describe("the SDK", () => {
  it("sends shipments and reads where their numbers come from", async () => {
    const client = await newProgram("shipments:write", "ledger:read");
    for (const n of [1, 2, 3]) {
      const body = shipment({ externalId: `S-${n}`, legs: [leg("1", `${n}`)] });
      // The client's types know the fields; the test's shipment has read-only lists.
      await client.saveShipment({ body: structuredClone(body) as never });
    }
    const { seq, total } = await client.getEmissions({ group_by: "lane" });
    expect([seq, total.wtwCo2eKg]).toEqual([3, "72.000000"]);
    const names: string[] = [];
    for await (const page of pages(client.listShipments, { limit: 1 }, "after")) {
      names.push(...page.shipments.map((each) => each.externalId));
    }
    expect(names).toEqual(["S-3", "S-2", "S-1"]);
    const { shipments } = await client.listShipments({ limit: 1 });
    const { legs } = await client.getLineage({ id: shipments[0]!.id, seq });
    expect(legs[0]?.wtwCo2eKg).toBe("36.000000");
  });

  it("imports a file from a stream", async () => {
    const client = await newProgram("shipments:write");
    const body = new Blob([
      `${COLUMNS.join(",")}\nS-1${",".repeat(COLUMNS.length - 1)}\n`,
    ]).stream();
    const { id } = await client.importFile({
      file_name: "stream.csv",
      body: body,
    });
    while ((await client.getImport({ id })).status !== "succeeded") {
      await runNextJob({ pool, handlers: HANDLERS, log: () => undefined });
    }
    const { imports } = await client.listImports();
    expect(imports).toMatchObject([{ id, fileName: "stream.csv", rejected: 1 }]);
    expect((await client.listImportErrors({ id })).errors.length).toBeGreaterThan(0);
  });

  it("reports a missing scope", async () => {
    const client = await newProgram("shipments:write");
    await expect(client.getEmissions()).rejects.toMatchObject({ status: 403, code: "forbidden" });
  });

  it("accepts what the API signs", async () => {
    const secret = secretFor(webhookKey, "endpoint");
    const body = JSON.stringify({ type: "webhook.test", timestamp: "", data: {} });
    const headers = signedHeaders(secret, "m-1", body, Math.floor(Date.now() / 1000));
    expect((await verifyWebhook(secret, headers, body)).type).toBe("webhook.test");
    const other = secretFor(webhookKey, "another endpoint");
    await expect(verifyWebhook(other, headers, body)).rejects.toThrow("does not fit");
  });
});
