import { withTenant } from "@plimsoll/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { freshDatabase } from "../../../packages/db/test/support/db.ts";
import { migrate } from "../../../packages/db/src/index.ts";
import { DEMO_TENANT, seedDemo } from "../scripts/demo.ts";
import { createApp } from "../src/app.ts";
import { admin, read } from "./support.ts";

type Total = { ttwCo2eKg: string; wtwCo2eKg: string | null; legs: number; refused: number };
type Changes = { summary: { causes: string[]; legs: number }[] };
const account = { email: "demo@example.invalid", password: "demo" };

describe("the demonstration ledger", () => {
  let db: Awaited<ReturnType<typeof freshDatabase>>;
  let get: <T>(path: string) => Promise<T>;

  beforeAll(async () => {
    db = await freshDatabase(admin);
    await migrate(db.owner);
    await seedDemo(db.owner, db.app, account);
    const api = createApp({ pool: db.app, log: () => undefined, webhookKey: Buffer.alloc(32) });
    const login = await api.request("/v1/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(account),
    });
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    get = async (path) => read(await api.request(`/v1${path}`, { headers: { cookie } }));
  }, 60_000);
  afterAll(() => db.drop());

  const totalAt = async (moment: string): Promise<Total> =>
    (await get<{ total: Total }>(`/emissions?as_of=${moment}`)).total;

  it("says that its shipments are invented", async () => {
    expect(await get("/session")).toMatchObject({ tenantName: DEMO_TENANT });
    expect(DEMO_TENANT).toContain("invented");
  });

  it("has no full total until an edition covers 2026, and explains the difference", async () => {
    const spring = await totalAt("2026-05-01T00:00:00Z");
    expect(spring.wtwCo2eKg).toBeNull();
    expect(spring.refused).toBeGreaterThan(0);
    const summer = await totalAt("2026-09-01T00:00:00Z");
    expect(summer).toMatchObject({ refused: 0, legs: spring.legs });
    expect(summer.wtwCo2eKg).not.toBeNull();
    const why = await get<Changes>(
      "/emissions/changes?from_as_of=2026-05-01T00:00:00Z&to_as_of=2026-09-01T00:00:00Z",
    );
    expect(why.summary).toMatchObject([{ causes: ["factor_changed"], legs: spring.refused }]);
  });

  it("corrects a typing error without touching the report that had it", async () => {
    const before = await totalAt("2026-10-31T00:00:00Z");
    const after = await totalAt("2026-11-30T00:00:00Z");
    expect(Number(after.ttwCo2eKg)).toBeLessThan(Number(before.ttwCo2eKg));
    const why = await get<Changes>("/emissions/changes?from_as_of=2026-10-31T00:00:00Z");
    expect(why.summary.map(({ causes }) => causes).sort()).toEqual([
      ["activity_corrected"],
      ["removed"],
    ]);
  });

  it("leaves the ledger append-only", async () => {
    const { rows } = await db.owner.query<{ off: number }>(
      `SELECT count(*)::integer AS off FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'O'`,
    );
    expect(rows[0]?.off).toBe(0);
    const { rows: tables } = await db.owner.query<{ relname: string }>(
      `SELECT relname FROM pg_class WHERE relname IN ('publications', 'ledger_heads')
          AND NOT relforcerowsecurity`,
    );
    expect(tables).toEqual([]);
    const { tenantId } = await get<{ tenantId: string }>("/session");
    await expect(
      withTenant(db.owner, tenantId, (tx) => tx.query("UPDATE publications SET run_hash = 'x'")),
    ).rejects.toThrow("append-only");
  });
});
