import { describe, expect, it } from "vitest";

import {
  type Actor,
  createApiKey,
  createImport,
  createUser,
  importJob,
  finishUpload,
  listApiKeys,
  type Pool,
  readApiKey,
  revokeApiKey,
  saveShipment,
  stageRows,
  startCalcRun,
  calcRunJob,
  takeToken,
  withTenant,
} from "../src/index.ts";
import { correctFactors, newTenant, pools, shipment } from "./support/db.ts";

const { app, owner } = pools();
let people = 0;
async function newAdmin(): Promise<{ tenant: string; family: string; person: string }> {
  const { tenant, family } = await newTenant(owner);
  people += 1;
  const email = `keys-${people}@example.invalid`;
  const user = { email, password: "x", tenantId: tenant, role: "admin" } as const;
  return { tenant, family, person: await createUser(owner, user) };
}
const reader = { name: "Reports", scopes: ["ledger:read"], expiresInDays: null } as const;

describe("API keys", () => {
  it("open their own tenant with their own scopes, and are not stored", async () => {
    const { tenant, person } = await newAdmin();
    const { id, token } = await createApiKey(app, tenant, reader, person);
    expect(token).toMatch(/^plimsoll_[\w-]{43}$/);
    expect(await readApiKey(app, token)).toEqual({ id, tenantId: tenant, scopes: ["ledger:read"] });
    expect(await readApiKey(app, `${token}x`)).toBeNull();
    const { rows } = await owner.query<{ row: string }>("SELECT k::text AS row FROM api_keys k");
    expect(rows.some(({ row }) => row.includes(token.slice(20)))).toBe(false);
    const [listed] = await listApiKeys(app, tenant);
    expect(listed).toMatchObject({ id, name: "Reports", prefix: token.slice(0, 15) });
    expect(listed?.lastUsedAt).not.toBeNull();
  });

  it("end when revoked or expired, and stay in the list", async () => {
    const { tenant, person } = await newAdmin();
    const revoked = await createApiKey(app, tenant, reader, person);
    const expired = await createApiKey(app, tenant, { ...reader, expiresInDays: 1 }, person);
    expect(await readApiKey(app, expired.token)).not.toBeNull();
    await owner.query("UPDATE api_keys SET expires_at = now() WHERE id = $1", [expired.id]);
    expect(await readApiKey(app, expired.token)).toBeNull();
    expect(await revokeApiKey(app, tenant, revoked.id, person)).toBe(true);
    expect(await readApiKey(app, revoked.token)).toBeNull();
    const [second, first] = await listApiKeys(app, tenant);
    expect([first?.status, second?.status]).toEqual(["revoked", "expired"]);
    expect(await revokeApiKey(app, tenant, revoked.id, person)).toBe(true);
    expect((await listApiKeys(app, tenant))[1]).toEqual(first);
  });

  it("belong to one tenant", async () => {
    const [a, b] = [await newAdmin(), await newAdmin()];
    const { id, token } = await createApiKey(app, a.tenant, reader, a.person);
    expect(await listApiKeys(app, b.tenant)).toEqual([]);
    expect(await revokeApiKey(app, b.tenant, id, b.person)).toBe(false);
    expect(await readApiKey(app, token)).not.toBeNull();
  });

  it("are named by whatever they publish", async () => {
    const { tenant, family, person } = await newAdmin();
    const { id } = await createApiKey(app, tenant, reader, person);
    const program: Actor = { userId: null, keyId: id };
    await saveShipment(app, tenant, shipment(), program);
    const file = await createImport(app, tenant, "a.csv", program);
    await stageRows(app, tenant, file, [{ line: 2, cells: {} }]);
    await finishUpload(app, tenant, file, { bytes: 1, sha256: "", rows: 1, ignoredColumns: [] });
    await importJob(() => shipment({ externalId: "S-2" })).step(app, tenant, file);
    await correctFactors(owner, family, "0.2");
    const period = { from: "2025-01-01", to: "2026-01-01" };
    const run = await startCalcRun(app, tenant, period, program);
    await calcRunJob().step(app, tenant, run);
    await saveShipment(app, tenant, shipment({ origin: "Bremen" }), {
      userId: person,
      keyId: null,
    });
    const { rows } = await withTenant(app, tenant, (tx) =>
      tx.query(
        "SELECT published_by AS person, published_by_key AS key FROM publications ORDER BY seq",
      ),
    );
    const byKey = { person: null, key: id };
    expect(rows).toEqual([byKey, byKey, byKey, { person, key: null }]);
  });
});

describe("a rate limit", () => {
  const takeMany = (pool: Pool, bucket: string, times: number, everySeconds: number) =>
    Promise.all(
      Array.from({ length: times }, () => takeToken(pool, bucket, { burst: 5, everySeconds })),
    );

  it("lets a burst through and no more, also when all come at once", async () => {
    const waits = await takeMany(app, crypto.randomUUID(), 20, 60);
    expect(waits.filter((wait) => wait === 0)).toHaveLength(5);
    for (const wait of waits.filter((each) => each > 0)) {
      expect(wait).toBeGreaterThan(55);
      expect(wait).toBeLessThanOrEqual(60);
    }
  });

  it("gives back one at a time, and never more than the burst", async () => {
    const bucket = crypto.randomUUID();
    await takeMany(app, bucket, 5, 60);
    const passes = async (seconds: number): Promise<number> => {
      const back =
        "UPDATE rate_limits SET full_at = full_at - make_interval(secs => $2) WHERE bucket = $1";
      await owner.query(back, [bucket, seconds]);
      return (await takeMany(app, bucket, 10, 60)).filter((wait) => wait === 0).length;
    };
    expect(await passes(61)).toBe(1);
    expect(await passes(120)).toBe(2);
    expect(await passes(86_400)).toBe(5);
  });

  it("does not let one bucket empty another", async () => {
    await takeMany(app, crypto.randomUUID(), 10, 60);
    expect(await takeToken(app, crypto.randomUUID(), { burst: 1, everySeconds: 60 })).toBe(0);
  });

  it("forgets buckets that are full again", async () => {
    await owner.query("INSERT INTO rate_limits VALUES ('long ago', now() - interval '1 day')");
    for (let i = 0; i < 2000; i += 1) {
      await takeToken(app, `sweep-${i}`, { burst: 5, everySeconds: 0.001 });
      const old = await owner.query("SELECT 1 FROM rate_limits WHERE bucket = 'long ago'");
      if (old.rowCount === 0) return;
    }
    throw new Error("nothing was swept");
  });
});
