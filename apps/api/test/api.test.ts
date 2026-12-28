import { readFile } from "node:fs/promises";

import { createPool, runNextJob } from "@plimsoll/db";
import { describe, expect, it } from "vitest";

import {
  correctFactors,
  leg,
  recalculate,
  shipment,
} from "../../../packages/db/test/support/db.ts";
import { createApp, document } from "../src/app.ts";
import { HANDLERS } from "../src/jobs.ts";
import { api, logged, newClient, owner, PASSWORD, pool, read, send } from "./support.ts";

type ErrorBody = { error: { code: string; requestId: string; issues?: { path: string }[] } };
const code = async (response: Response): Promise<string> =>
  (await read<ErrorBody>(response)).error.code;

describe("the contract", () => {
  it("matches the committed openapi.json (pnpm --filter @plimsoll/api openapi)", async () => {
    const committed = await readFile(new URL("../openapi.json", import.meta.url), "utf8");
    expect(JSON.parse(committed)).toEqual(JSON.parse(JSON.stringify(document(api))));
    expect(await read(await send("GET", "/v1/openapi.json"))).toEqual(JSON.parse(committed));
  });
});

describe("sessions", () => {
  it("live in a cookie that scripts and other sites cannot use", async () => {
    const { email, tenant, call } = await newClient();
    const response = await send("POST", "/v1/session", { body: { email, password: PASSWORD } });
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^__Host-plimsoll=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    expect(await read(await call("GET", "/v1/session"))).toMatchObject({
      email,
      tenantId: tenant,
      role: "analyst",
    });
  });

  it("answer a wrong password and an unknown address alike", async () => {
    const { email } = await newClient();
    const bodies = await Promise.all(
      [email, "nobody@example.invalid"].map(async (address) => {
        const body = { email: address, password: "wrong" };
        const response = await send("POST", "/v1/session", { body });
        expect(response.status).toBe(401);
        const { error } = await read<ErrorBody>(response);
        return { ...error, requestId: "" };
      }),
    );
    expect(bodies[0]).toEqual(bodies[1]);
  });

  it("end on the server, not only in the browser", async () => {
    const { call } = await newClient();
    expect((await call("DELETE", "/v1/session")).status).toBe(204);
    expect((await call("GET", "/v1/session")).status).toBe(401);
  });
});

describe("requests", () => {
  it("that are not JSON are refused, so a form on another site cannot send one", async () => {
    const { cookie } = await newClient();
    const response = await api.request("/v1/shipments", {
      method: "POST",
      headers: { cookie, "content-type": "text/plain" },
      body: JSON.stringify(shipment()),
    });
    expect([response.status, await code(response)]).toEqual([415, "unsupported_media_type"]);
  });

  it.each<[string, unknown]>([
    [
      "a JSON number",
      { ...leg("1", "10"), mass: { value: 10, unit: "tonne", quality: "primary" } },
    ],
    ["a zero", leg("1", "0.000")],
    ["seven decimals", leg("1", "1.0000001")],
    ["an impossible date", leg("1", "1", { activityDate: "2025-02-30" })],
    ["year zero", leg("1", "1", { activityDate: "0000-01-01" })],
    ["a null character", leg("a\u0000b", "1")],
    ["a broken surrogate", leg("\ud800", "1")],
    ["an unknown field", { ...leg("1", "1"), co2eKg: "0" }],
  ])("with %s in a leg are refused with its path", async (_name, bad) => {
    const { call } = await newClient();
    const response = await call("POST", "/v1/shipments", { ...shipment(), legs: [bad] });
    expect(response.status).toBe(400);
    const { error } = await read<ErrorBody>(response);
    expect(error.code).toBe("invalid_request");
    expect(error.issues?.[0]?.path).toMatch(/^legs\.0/);
  });

  it("with broken JSON, a repeated leg or too much data are refused", async () => {
    const { call, cookie } = await newClient();
    const headers = { cookie, "content-type": "application/json" };
    const broken = await api.request("/v1/shipments", { method: "POST", headers, body: "{" });
    expect([broken.status, await code(broken)]).toEqual([400, "bad_request"]);
    const twice = await call(
      "POST",
      "/v1/shipments",
      shipment({ legs: [leg("1", "1"), leg("1", "2")] }),
    );
    expect([twice.status, await code(twice)]).toEqual([400, "duplicate_leg"]);
    const huge = await call("POST", "/v1/shipments", { origin: "x".repeat(1024 * 1024) });
    expect([huge.status, await code(huge)]).toEqual([413, "too_large"]);
  });

  it.each([
    "/v1/emissions?seq=1&as_of=2025-01-01T00:00:00Z",
    "/v1/emissions?as_of=yesterday",
    "/v1/emissions?group_by=password",
    "/v1/emissions/changes",
    "/v1/emissions/changes?from_seq=0&from_as_of=2025-01-01T00:00:00Z",
    "/v1/shipments/1/lineage",
  ])("%s is refused", async (path) => {
    const { call } = await newClient();
    expect((await call("GET", path)).status).toBe(400);
  });

  it("log no body, cookie or query, and hide the cause of a failure", async () => {
    const events: Record<string, unknown>[] = [];
    const down = createApp({
      pool: createPool("postgres://plimsoll_app@127.0.0.1:1/none"),
      log: (event) => events.push(event),
    });
    const response = await down.request("/v1/health");
    expect(response.status).toBe(500);
    const { error } = await read<ErrorBody>(response);
    expect(error).toEqual({
      code: "internal_error",
      message: "something went wrong on our side",
      requestId: error.requestId,
    });
    expect(events[0]).toMatchObject({ level: "error", requestId: error.requestId });

    const { call, email, cookie } = await newClient();
    await call("GET", "/v1/emissions?from=2025-01-01");
    const text = JSON.stringify(logged);
    for (const secret of [PASSWORD, email, cookie.split("=")[1]!, "from=2025"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("to an unknown path get the same envelope", async () => {
    const { call } = await newClient();
    const response = await call("GET", "/v1/nothing");
    expect([response.status, await code(response)]).toEqual([404, "not_found"]);
  });
});

describe("the ledger over HTTP", () => {
  it("answers what was reported then, what changed, and why", async () => {
    const { call, tenant, family } = await newClient();
    const saved = await read<{ id: string; seq: number }>(
      await call("POST", "/v1/shipments", shipment()),
    );
    expect(saved.seq).toBe(1);
    const then = await read<{ publishedAt: string }>(await call("GET", "/v1/emissions"));
    await correctFactors(owner, family, "0.12");
    await recalculate(pool, tenant, { from: "2025-01-01", to: "2026-01-01" });

    const asOf = encodeURIComponent(then.publishedAt);
    expect(await read(await call("GET", `/v1/emissions?as_of=${asOf}`))).toEqual(then);
    expect(await read(await call("GET", "/v1/emissions?seq=1"))).toEqual(then);
    expect(
      await read(await call("GET", "/v1/emissions?group_by=mode&from=2025-06-01&to=2025-07-01")),
    ).toMatchObject({ seq: 2, total: { ttwCo2eKg: "120.000000" }, groups: [{ key: "road" }] });

    expect(await read(await call("GET", `/v1/emissions/changes?from_as_of=${asOf}`))).toMatchObject(
      {
        fromSeq: 1,
        toSeq: 2,
        ttwDeltaKg: "20.000000",
        changes: [{ causes: ["factor_changed"] }],
      },
    );
    expect(await read(await call("GET", `/v1/shipments/${saved.id}/lineage?seq=1`))).toMatchObject({
      legs: [{ ttw: { co2eKg: "100.000000", factor: { value: "0.1" } } }],
    });
  });

  it("recalculates in the background, once per request, for its own tenant", async () => {
    const { call, family } = await newClient();
    await call("POST", "/v1/shipments", shipment());
    await correctFactors(owner, family, "0.2");
    const period = { from: "2025-01-01", to: "2026-01-01" };
    const started = await call("POST", "/v1/calc-runs", period);
    expect(started.status).toBe(202);
    const location = started.headers.get("location") ?? "";
    expect(await read(await call("GET", location))).toMatchObject({ status: "queued", seq: null });
    // Other tests of this file queue work too; whoever comes first does it.
    await expect
      .poll(async () => {
        await runNextJob({ pool, handlers: HANDLERS, log: () => undefined });
        return read(await call("GET", location));
      })
      .toMatchObject({ status: "succeeded", written: 1, seq: 2, ...period });
    const backwards = { from: period.to, to: period.from };
    expect((await call("POST", "/v1/calc-runs", backwards)).status).toBe(400);
  });

  it("knows no future and no publication that was never made", async () => {
    const { call } = await newClient();
    const future = await call("GET", "/v1/emissions?as_of=2999-01-01T00:00:00Z");
    expect([future.status, await code(future)]).toEqual([400, "future_moment"]);
    const missing = await call("GET", "/v1/emissions?seq=5");
    expect([missing.status, await code(missing)]).toEqual([404, "unknown_publication"]);
  });

  it("lets an auditor read and not write", async () => {
    const { call } = await newClient("auditor");
    expect((await call("GET", "/v1/emissions")).status).toBe(200);
    const write = await call("POST", "/v1/shipments", shipment());
    expect([write.status, await code(write)]).toEqual([403, "forbidden"]);
  });

  it("shows the licence of every factor set", async () => {
    const { call, family } = await newClient();
    const { factorSets } = await read<{ factorSets: { id: string; details: object }[] }>(
      await call("GET", "/v1/factor-sets"),
    );
    const own = factorSets.find((set) => set.id === `${family}-2025`);
    expect(own?.details).toMatchObject({ licence: { name: "none" }, attribution: "SYNTHETIC" });
  });
});
