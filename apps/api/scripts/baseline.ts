/**
 * Measures imports, recalculation and reports on a database of its own, which it removes again.
 *
 *   pnpm --filter @plimsoll/api baseline 100000             # prints
 *   pnpm --filter @plimsoll/api baseline 100000 out.json    # and writes the figures
 *
 * The factors and shipments are SYNTHETIC. The API runs inside this process, so the figures
 * include parsing, checks and the database, and no network.
 */
import { statfs, writeFile } from "node:fs/promises";
import { cpus, release, totalmem, type } from "node:os";

import {
  createDatabase,
  createPool,
  createRoles,
  createTenant,
  createUser,
  emissionsSql,
  loadFactorSets,
  migrate,
  type Pool,
  withTenant,
  type StepResult,
} from "@plimsoll/db";
import type { FactorSet } from "@plimsoll/factors";

import { startCluster } from "../../../packages/db/scripts/dev-db.ts";
import { createApp } from "../src/app.ts";
import { COLUMNS } from "../src/imports/csv.ts";
import { HANDLERS } from "../src/jobs.ts";

const legs = Number(process.argv[2] ?? 20_000);
const output = process.argv[3];
const SAMPLES = 20;
const NEEDED_GB = 3 + legs / 200_000;

const { bavail, bsize } = await statfs(".");
if ((bavail * bsize) / 1e9 < NEEDED_GB) {
  throw new Error(`needs ${NEEDED_GB} GB free, there are ${((bavail * bsize) / 1e9).toFixed(1)}`);
}

const MODES = ["road", "sea", "rail"] as const;
const synthetic = (id: string, scale: number): FactorSet => ({
  id,
  publisher: "SYNTHETIC",
  title: "Invented for measuring",
  version: "1",
  published: "2025-01-01",
  sourceUrl: "https://example.invalid",
  sourceSha256: "",
  licence: { name: "none", url: "https://example.invalid" },
  attribution: "SYNTHETIC",
  validity: { from: "2025-01-01", to: "2026-01-01", basis: "convention", note: "" },
  gwp: "none",
  factors: MODES.flatMap((mode, i) =>
    (["ttw", "wtt"] as const).map((stage) => ({
      id: `${id}/${mode}/${stage}`,
      factorSet: id,
      mode,
      category: `synthetic/${mode}`,
      stage,
      value: `0.0${(i + 1) * scale}`,
      unit: "kgCO2e/tonne-km" as const,
      distance: { basis: "actual" as const, stated: true },
      quality: "default" as const,
      validFrom: "2025-01-01",
      validTo: "2026-01-01",
      sourceRef: "SYNTHETIC",
    })),
  ),
});

/** Two legs per shipment, 200 customers, 60 lanes, spread over a year. The same every time. */
function* file(): Generator<string> {
  yield `${COLUMNS.join(",")}\n`;
  for (let i = 0; i < legs; i += 1) {
    const s = Math.floor(i / 2);
    const day = new Date(Date.UTC(2025, 0, 1 + (s % 365))).toISOString().slice(0, 10);
    const customer = (s * 7) % 200;
    const lane = (s * 13) % 60;
    const mode = MODES[(s + i) % 3] ?? "road";
    yield (
      [
        `S-${s}`,
        `C-${customer}`,
        `Customer ${customer}`,
        `Origin ${lane % 10}`,
        `Destination ${Math.floor(lane / 10)}`,
        `${i % 2}`,
        mode,
        `synthetic/${mode}`,
        `${1 + (i % 24)}.${i % 1000}`,
        "tonne",
        "primary",
        `${50 + (i % 900)}`,
        "km",
        "actual",
        "modelled",
        day,
      ].join(",") + "\n"
    );
  }
}

const NAME = `plimsoll_baseline_${process.pid}`;
const adminUrl = await startCluster();
const admin = createPool(adminUrl, 1);
const inside = (role: string): Pool => {
  const url = new URL(adminUrl);
  url.username = role;
  url.pathname = `/${NAME}`;
  return createPool(url.href);
};
const seconds = async (work: () => Promise<unknown>): Promise<number> => {
  const start = performance.now();
  await work();
  return (performance.now() - start) / 1000;
};
/** Progress goes to the error stream, so that the result can be piped. */
const note = (text: string): void => {
  console.error(`${Math.round(performance.now() / 1000)} s  ${text}`);
};
const round = (n: number): number => Number(n.toFixed(2));

await createRoles(admin);
await createDatabase(admin, NAME);
const owner = inside("plimsoll_owner");
const pool = inside("plimsoll_app");
try {
  await migrate(owner);
  await loadFactorSets(owner, [synthetic("baseline-2025", 1)]);
  const tenant = await createTenant(owner, "Baseline", "baseline");
  const account = { email: "baseline@example.invalid", password: "baseline" };
  await createUser(owner, { ...account, tenantId: tenant, role: "analyst" });
  const errors: unknown[] = [];
  const log = (event: Record<string, unknown>): void => {
    if (event["level"] === "error") errors.push(event);
  };
  // The limits are counted, and so cost what they cost, but never reached.
  const plenty = { burst: 1_000_000, everySeconds: 0.001 };
  const api = createApp({
    pool,
    log,
    webhookKey: Buffer.alloc(32),
    limits: { requests: plenty, signIn: plenty },
  });
  const login = await api.request("/v1/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(account),
  });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const call = async (path: string, init: RequestInit = {}): Promise<Record<string, unknown>> => {
    const headers = { cookie, ...(init.headers as Record<string, string> | undefined) };
    const response = await api.request(`/v1${path}`, { ...init, headers });
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
    return (await response.json()) as Record<string, unknown>;
  };

  /** Runs one job step by step, to see the longest step as well as the sum. */
  const work = async (kind: string, id: string): Promise<{ total: number; longest: number }> => {
    const handler = HANDLERS[kind];
    if (!handler) throw new Error(kind);
    const steps: number[] = [];
    const states: StepResult[] = [];
    while ((states.at(-1) ?? "more") === "more") {
      const step = async (): Promise<void> => {
        states.push(await handler.step(pool, tenant, id));
      };
      steps.push(await seconds(step));
    }
    const total = steps.reduce((a, b) => a + b, 0);
    const result = { total: round(total), longest: round(Math.max(...steps)) };
    note(`${kind}: ${JSON.stringify(result)}`);
    return result;
  };

  let importId = "";
  let peak = 0;
  const memory = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 50);
  const uploadSeconds = await seconds(async () => {
    const encoder = new TextEncoder();
    const rows = file();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        let chunk = "";
        while (chunk.length < 65_536) {
          const next = rows.next();
          if (next.done === true) break;
          chunk += next.value;
        }
        if (chunk === "") controller.close();
        else controller.enqueue(encoder.encode(chunk));
      },
    });
    const init = { method: "POST", headers: { "content-type": "text/csv" }, body, duplex: "half" };
    importId = String((await call("/imports", init as RequestInit))["id"]);
  });
  note(`uploaded in ${round(uploadSeconds)} s`);
  const importing = await work("import", importId);
  const outcome = await call(`/imports/${importId}`);
  if (outcome["saved"] !== Math.ceil(legs / 2)) throw new Error(JSON.stringify(outcome));
  const { seq: firstSeq } = (await call("/emissions")) as { seq: number };

  const recalculate = async (): Promise<Record<string, unknown>> => {
    const { id } = await call("/calc-runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: "2025-01-01", to: "2026-01-01" }),
    });
    const time = await work("calc_run", String(id));
    const run = await call(`/calc-runs/${String(id)}`);
    return { ...time, written: run["written"], runHash: run["runHash"] };
  };
  const unchanged = await recalculate();
  const again = await recalculate();
  await loadFactorSets(owner, [synthetic("baseline-2025-r2", 2)], {
    "baseline-2025-r2": "baseline-2025",
  });
  const corrected = await recalculate();
  await owner.query("ANALYZE");

  const { changes } = (await call(`/emissions/changes?from_seq=${firstSeq}&limit=1`)) as {
    changes: { shipmentId: string }[];
  };
  const reports: Record<string, string> = {
    "emissions by customer, latest": "/emissions",
    "emissions by customer, before the correction": `/emissions?seq=${firstSeq}`,
    "emissions by month, latest": "/emissions?group_by=month",
    "emissions by lane, one month": "/emissions?group_by=lane&from=2025-06-01&to=2025-07-01",
    "the largest shipments, latest": "/shipments",
    "the largest shipments of one customer": "/shipments?customer=C-7",
    "the last 100 publications": "/publications",
    "changes made by the correction": `/emissions/changes?from_seq=${firstSeq}`,
    "lineage of one shipment": `/shipments/${changes[0]?.shipmentId ?? ""}/lineage`,
  };
  const latency: Record<string, { p50: number; p95: number }> = {};
  for (const [name, path] of Object.entries(reports)) {
    const times: number[] = [];
    await call(path);
    for (let i = 0; i < SAMPLES; i += 1) times.push((await seconds(() => call(path))) * 1000);
    times.sort((a, b) => a - b);
    const at = (q: number): number => Math.round(times[Math.ceil(q * SAMPLES) - 1] ?? 0);
    latency[name] = { p50: at(0.5), p95: at(0.95) };
    note(`${name}: ${JSON.stringify(latency[name])}`);
  }
  clearInterval(memory);

  const { seq } = (await call("/emissions")) as { seq: number };
  const plan = await withTenant(pool, tenant, (tx) =>
    tx.query<{ "QUERY PLAN": string }>(
      `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
      ${emissionsSql("customer")}`
        .replace("$1", String(seq))
        .replaceAll(/\$[23]/g, "NULL"),
    ),
  );
  const { rows: sizes } = await admin.query<{ mb: number }>(
    "SELECT (pg_database_size($1) / 1048576)::integer AS mb",
    [NAME],
  );
  const result = {
    legs,
    measured: new Date().toISOString().slice(0, 10),
    hardware: {
      cpu: cpus()[0]?.model.trim(),
      threads: cpus().length,
      memoryGb: Math.round(totalmem() / 2 ** 30),
      system: `${type()} ${release()}`,
      node: process.version,
    },
    uploadSeconds: round(uploadSeconds),
    importing,
    legsPerMinute: Math.round((legs / (uploadSeconds + importing.total)) * 60),
    recalculation: {
      unchanged,
      corrected,
      sameHashTwice: unchanged["runHash"] === again["runHash"],
    },
    reportsMs: { samples: SAMPLES, ...latency },
    peakProcessMemoryMb: Math.round(peak / 2 ** 20),
    databaseMb: sizes[0]?.mb,
    errors: errors.length,
  };
  console.log(JSON.stringify(result, null, 2));
  console.log(plan.rows.map((row) => row["QUERY PLAN"]).join("\n"));
  if (output) await writeFile(output, `${JSON.stringify(result, null, 2)}\n`);
} finally {
  await Promise.all([owner.end(), pool.end()]);
  await admin.query(`DROP DATABASE ${NAME} WITH (FORCE)`);
  await admin.end();
}
