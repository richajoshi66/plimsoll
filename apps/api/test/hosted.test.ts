/** The API as Vercel would run it: the built file, and no worker process beside it. */
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type RequestListener, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPool, createUser, type JobHandler, migrate, withTenant } from "@plimsoll/db";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { freshDatabase, newTenant, pools } from "../../../packages/db/test/support/db.ts";
import { buildFunction } from "../scripts/build-function.ts";
import { COLUMNS } from "../src/imports/csv.ts";
import { createHosted } from "../src/hosted.ts";
import { createWaker } from "../src/wake.ts";

const { admin } = pools();
/** The queue is shared by all tenants, so this file has a database to itself. */
let database: Awaited<ReturnType<typeof freshDatabase>>;
let appUrl: string;
beforeAll(async () => {
  database = await freshDatabase(admin);
  await migrate(database.owner);
  const { rows } = await admin.query<{ name: string }>(
    "SELECT datname AS name FROM pg_stat_activity WHERE pid = $1",
    [(await database.app.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid],
  );
  const url = new URL(inject("appUrl"));
  url.pathname = `/${rows[0]?.name ?? ""}`;
  appUrl = url.href;
});
afterAll(() => database.drop());

const waiting = async (kind: string): Promise<number | null> =>
  (await database.owner.query("SELECT 1 FROM jobs WHERE kind = $1", [kind])).rowCount;

async function serve(listener: RequestListener): Promise<{ server: Server; url: string }> {
  const server = createServer(listener).listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` };
}

describe("the built function", () => {
  it("answers, and works on an import after the answer without anyone polling", async () => {
    const folder = await mkdtemp(join(tmpdir(), "plimsoll-function-"));
    // What Vercel provides: a place to register work that goes on after the answer.
    const afterwards: Promise<unknown>[] = [];
    Object.assign(globalThis, {
      [Symbol.for("@vercel/request-context")]: {
        get: () => ({ waitUntil: (work: Promise<unknown>) => afterwards.push(work) }),
      },
    });
    process.env["DATABASE_URL"] = appUrl;
    process.env["PLIMSOLL_WEBHOOK_KEY"] = randomBytes(32).toString("base64");
    let server: Server | undefined;
    try {
      await buildFunction(folder);
      const place = `${folder}/functions/index.func`;
      const config = JSON.parse(await readFile(`${place}/.vc-config.json`, "utf8")) as {
        handler: string;
      };
      const listener = createRequire(import.meta.url)(`${place}/${config.handler}`) as
        RequestListener | { default: RequestListener };
      const running = await serve(typeof listener === "function" ? listener : listener.default);
      server = running.server;

      const { tenant } = await newTenant(database.owner);
      const account = { email: "hosted@example.invalid", password: "correct horse battery" };
      await createUser(database.owner, { ...account, tenantId: tenant, role: "analyst" });
      const session = await fetch(`${running.url}/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(account),
      });
      const cookie = session.headers.get("set-cookie")?.split(";")[0] ?? "";

      const row: Partial<Record<(typeof COLUMNS)[number], string>> = {
        shipment_ref: "S-1",
        customer_ref: "C-1",
        customer_name: "Customer One",
        origin: "Hamburg",
        destination: "Vienna",
        leg_ref: "1",
        mode: "road",
        category: "synthetic/lorry",
        mass: "10",
        mass_unit: "tonne",
        mass_quality: "primary",
        distance: "100",
        distance_unit: "km",
        distance_basis: "actual",
        distance_quality: "primary",
        activity_date: "2025-06-15",
      };
      const [head, line] = [COLUMNS.join(), COLUMNS.map((name) => row[name] ?? "").join()];
      const sent = await fetch(`${running.url}/imports?file_name=legs.csv`, {
        method: "POST",
        headers: { cookie, "content-type": "text/csv" },
        body: `${head}\n${line}\n`,
      });
      expect(sent.status).toBe(202);
      await Promise.all(afterwards);
      expect(await waiting("import")).toBe(0);
      const total = await fetch(`${running.url}/emissions`, { headers: { cookie } });
      expect(await total.json()).toMatchObject({ total: { wtwCo2eKg: "120.000000" } });

      const big = await fetch(`${running.url}/imports?file_name=big.csv`, {
        method: "POST",
        headers: { cookie, "content-type": "text/csv" },
        body: `${head}\n${`${line}\n`.repeat(40_000)}`,
      });
      expect(big.status).toBe(400);
      expect(await big.text()).toContain("larger than 4 MiB");
      await Promise.all(afterwards);
    } finally {
      server?.close();
      await rm(folder, { recursive: true });
    }
  });

  it("serves nobody as a role that can step around row-level security", async () => {
    const listener = createHosted({
      DATABASE_URL: inject("ownerUrl"),
      PLIMSOLL_WEBHOOK_KEY: randomBytes(32).toString("base64"),
    });
    const { server, url } = await serve((request, response) => void listener(request, response));
    try {
      const answer = await fetch(`${url}/health`);
      expect(answer.status).toBe(503);
      expect(await answer.text()).not.toContain("role");
    } finally {
      server.close();
    }
  });

  it("does not start without an address for the database", () => {
    expect(() => createHosted({})).toThrow("DATABASE_URL is not set");
  });
});

describe("looking for work after a request", () => {
  const job = (step: JobHandler["step"]): JobHandler => ({ step, giveUp: async () => {} });
  const enqueue = async (tenant: string, kind: string): Promise<void> => {
    await withTenant(database.app, tenant, (tx) =>
      tx.query("SELECT enqueue_job($1, gen_random_uuid())", [kind]),
    );
  };

  it("does not miss a job that came after a worker had found nothing", async () => {
    const { tenant } = await newTenant(database.owner);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let started = (): void => undefined;
    const isWorking = new Promise<void>((resolve) => (started = resolve));
    const slow = job(async () => {
      started();
      await held;
      return "done";
    });
    const wake = createWaker({
      pool: database.app,
      log: () => undefined,
      budgetMs: 20_000,
      workers: [{ slow }, { quick: job(() => Promise.resolve("done")) }],
    });
    await enqueue(tenant, "slow");
    const first = wake();
    await isWorking;
    await new Promise((resolve) => setTimeout(resolve, 200)); // the other worker has gone idle
    await enqueue(tenant, "quick");
    const second = wake();
    release();
    await Promise.all([first, second]);
    expect(await waiting("quick")).toBe(0);
  });

  it("puts an unfinished job back when its time is over, for the next request", async () => {
    const { tenant } = await newTenant(database.owner);
    let steps = 0;
    let isLong = true;
    const long = job(async () => {
      steps += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return isLong ? "more" : "done";
    });
    const options = { pool: database.app, log: () => undefined, workers: [{ long }] };
    await enqueue(tenant, "long");
    await createWaker({ ...options, budgetMs: 300 })();
    expect(steps).toBeGreaterThan(1);
    expect(await waiting("long")).toBe(1);
    isLong = false;
    await createWaker({ ...options, budgetMs: 5000 })();
    expect(await waiting("long")).toBe(0);
  });

  it("says so when the database is away, and tries again with the next request", async () => {
    const away = createPool("postgres://plimsoll_app@127.0.0.1:1/none", 1);
    const messages: unknown[] = [];
    const wake = createWaker({
      pool: away,
      log: ({ message }) => messages.push(message),
      budgetMs: 1000,
      workers: [{}],
    });
    await wake();
    await wake();
    expect(messages).toEqual(Array(2).fill("worker cannot reach the queue"));
    await away.end();
  });
});
