/** What the database refuses, tried as the real roles. */
import { describe, expect, inject, it } from "vitest";

import {
  assertIsolatedRole,
  createDatabase,
  createImport,
  createPool,
  createWebhook,
  emissions,
  lineage,
  migrate,
  type Pool,
  prepareServer,
  saveShipment,
  stageRows,
  withTenant,
} from "../src/index.ts";
import { newTenant, pools, recalculate, shipment, withFreshDatabase } from "./support/db.ts";

const { app, owner, admin } = pools();

/** Tables that hold no tenant's data. A new table must be isolated or be added here on purpose. */
const SHARED = ["emission_factors", "factor_sets", "schema_migrations"];
/** Tables the application reaches through functions only. */
const CLOSED = ["api_keys", "jobs", "memberships", "rate_limits", "sessions", "users"];

describe("the roles", () => {
  it("under test are the ones that serve requests: no superuser, no bypass, no ownership", async () => {
    await expect(assertIsolatedRole(app)).resolves.toBeUndefined();
    const { rows } = await app.query<{ role: string }>("SELECT current_user AS role");
    expect(rows[0]?.role).toBe("plimsoll_app");
  });

  it.each([
    ["owner", owner],
    ["administrator", admin],
  ])("the application refuses to run as the %s", async (_name, pool) => {
    await expect(assertIsolatedRole(pool)).rejects.toThrow("step around row-level security");
  });

  it("database names are plain", async () => {
    await expect(createDatabase(admin, "x; DROP")).rejects.toThrow("not a plain database name");
  });
});

describe("a hosted server, whose administrator is no superuser", () => {
  it("gets safe roles and a database that migrates, and can be prepared again", async () => {
    const suffix = `${process.pid}_${Date.now()}`;
    const [host, name] = [`plimsoll_test_host_${suffix}`, `plimsoll_test_hosted_${suffix}`];
    // The attributes that Neon gives its administrator, and every role made outside SQL.
    await admin.query(`CREATE ROLE ${host} LOGIN CREATEDB CREATEROLE BYPASSRLS`);
    // Here the roles exist already. On a new server, creating them gives this right.
    await admin.query(`GRANT plimsoll_owner, plimsoll_app TO ${host} WITH ADMIN TRUE, SET FALSE`);
    const at = (user: string, database: string): Pool => {
      const url = new URL(inject("adminUrl"));
      url.username = user;
      url.pathname = `/${database}`;
      return createPool(url.href, 1);
    };
    const hosted = at(host, "postgres");
    const [itsOwner, itsApp] = [at("plimsoll_owner", name), at("plimsoll_app", name)];
    try {
      const passwords = { owner: "it's %I quoted", app: "another one" };
      await prepareServer(hosted, name, passwords);
      await prepareServer(hosted, name, passwords);
      expect((await migrate(itsOwner)).length).toBeGreaterThan(0);
      await expect(assertIsolatedRole(itsApp)).resolves.toBeUndefined();
      // The mistake this prevents: serving requests as a role that the host made.
      await expect(assertIsolatedRole(hosted)).rejects.toThrow("step around row-level security");
    } finally {
      await Promise.all([hosted, itsOwner, itsApp].map((pool) => pool.end()));
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.query("ALTER ROLE plimsoll_owner PASSWORD NULL");
      await admin.query("ALTER ROLE plimsoll_app PASSWORD NULL");
      await admin.query(`DROP OWNED BY ${host}`);
      await admin.query(`DROP ROLE ${host}`);
    }
  });
});

describe("row-level security", () => {
  it("is enabled, forced and has a policy on every table with tenant data", async () => {
    const { rows } = await owner.query<{ name: string; safe: boolean; open: boolean }>(`
      SELECT relname AS name, relrowsecurity AND relforcerowsecurity AND EXISTS (
               SELECT 1 FROM pg_policy WHERE polrelid = c.oid) AS safe,
             has_table_privilege('plimsoll_app', c.oid, 'SELECT, INSERT, UPDATE, DELETE') AS open
        FROM pg_class c WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
       ORDER BY 1`);
    const unsafe = rows.filter((row) => !row.safe);
    expect(unsafe.map((row) => row.name)).toEqual([...SHARED, ...CLOSED].sort());
    expect(unsafe.filter((row) => row.open).map((row) => row.name)).toEqual(SHARED.slice(0, 2));
  });

  const tenantTables = async (): Promise<string[]> => {
    const { rows } = await owner.query<{ name: string }>(`
      SELECT table_name AS name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'tenant_id'`);
    return rows.map((row) => row.name).filter((name) => !CLOSED.includes(name));
  };

  it.each<[string, Pool]>([
    ["application", app],
    ["owner", owner],
  ])("hides every row from the %s of another tenant, and of none", async (_name, pool) => {
    const a = await newTenant(owner);
    const b = await newTenant(owner);
    await saveShipment(app, a.tenant, shipment());
    await recalculate(app, a.tenant, { from: "2025-01-01", to: "2026-01-01" });
    // Results are deleted once published, so put one back to have something to hide.
    await withTenant(app, a.tenant, (tx) =>
      tx.query(`INSERT INTO calc_results (tenant_id, run_id, leg_id, supersedes_id)
                SELECT r.tenant_id, r.id, e.leg_id, e.id FROM calc_runs r, ledger_entries e`),
    );
    const file = await createImport(app, a.tenant, "a.csv");
    await stageRows(app, a.tenant, file, [{ line: 2, cells: {} }]);
    await withTenant(app, a.tenant, (tx) =>
      tx.query(`INSERT INTO import_errors (tenant_id, import_id, n, line, message)
                SELECT tenant_id, id, 1, 2, 'x' FROM imports`),
    );
    const events = ["publication.created"] as const;
    await createWebhook(app, a.tenant, { url: "https://example.invalid", events }, null);
    await saveShipment(app, a.tenant, shipment({ origin: "Bremen" }));
    await withTenant(app, a.tenant, (tx) =>
      tx.query(`INSERT INTO webhook_attempts (tenant_id, delivery_id, n, ms)
                SELECT tenant_id, id, 1, 0 FROM webhook_deliveries`),
    );
    const tables = await tenantTables();
    expect(tables.length).toBeGreaterThanOrEqual(16);
    for (const table of tables) {
      const count = `SELECT count(*)::integer AS n FROM ${table} WHERE tenant_id = $1`;
      const seenBy = async (tenant: string): Promise<number | undefined> =>
        (await withTenant(pool, tenant, (tx) => tx.query<{ n: number }>(count, [a.tenant]))).rows[0]
          ?.n;
      expect(await seenBy(a.tenant), table).toBeGreaterThan(0);
      expect(await seenBy(b.tenant), table).toBe(0);
      expect((await pool.query<{ n: number }>(count, [a.tenant])).rows[0]?.n, table).toBe(0);
    }
  });

  it("refuses to write a row for another tenant", async () => {
    const a = await newTenant(owner);
    const b = await newTenant(owner);
    const insert = "INSERT INTO shipments (tenant_id, external_id) VALUES ($1, 'x')";
    await expect(withTenant(app, b.tenant, (tx) => tx.query(insert, [a.tenant]))).rejects.toThrow(
      "row-level security",
    );
  });

  it("does not let a reference cross tenants", async () => {
    const a = await newTenant(owner);
    const b = await newTenant(owner);
    const { id } = await saveShipment(app, a.tenant, shipment());
    expect(await lineage(app, b.tenant, id)).toBeNull();
    await expect(
      withTenant(app, b.tenant, (tx) =>
        tx.query(
          "INSERT INTO legs (tenant_id, shipment_id, reference) VALUES (app_tenant(), $1, 'x')",
          [id],
        ),
      ),
    ).rejects.toThrow("foreign key");
  });

  it("does not leave a tenant behind on a pooled connection", async () => {
    const { tenant } = await newTenant(owner);
    const tx = await app.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
      await tx.query("COMMIT");
      const { rows } = await tx.query<{ tenant: string | null }>("SELECT app_tenant() AS tenant");
      expect(rows[0]?.tenant).toBeNull();
    } finally {
      tx.release();
    }
  });
});

describe("the ledger is append-only", () => {
  const APPEND_ONLY = ["ledger_entries", "publications", "leg_revisions", "shipment_revisions"];

  it.each(APPEND_ONLY)("%s cannot be updated or deleted", async (table) => {
    const { tenant } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    for (const sql of [`UPDATE ${table} SET tenant_id = tenant_id`, `DELETE FROM ${table}`]) {
      const run = (pool: Pool): Promise<unknown> => withTenant(pool, tenant, (tx) => tx.query(sql));
      await expect(run(app), `application: ${sql}`).rejects.toThrow("permission denied");
      await expect(run(owner), `owner: ${sql}`).rejects.toThrow("append-only");
    }
  });

  it("no table of it can be truncated, not even by the owner", async () => {
    // TRUNCATE locks whole tables before any trigger runs, which can deadlock with other tests.
    await withFreshDatabase(admin, async (fresh) => {
      await migrate(fresh);
      for (const table of APPEND_ONLY) {
        await expect(app.query(`TRUNCATE ${table}`), table).rejects.toThrow("permission denied");
        await expect(fresh.query(`TRUNCATE ${table} CASCADE`), table).rejects.toThrow(
          "append-only",
        );
      }
    });
  });

  it("the application cannot move the head of the ledger", async () => {
    const { tenant } = await newTenant(owner);
    await expect(
      withTenant(app, tenant, (tx) => tx.query("UPDATE ledger_heads SET seq = 0")),
    ).rejects.toThrow("permission denied");
  });

  it("a publication's number, time and transaction are assigned, whatever is supplied", async () => {
    const { tenant } = await newTenant(owner);
    const { rows } = await withTenant(app, tenant, (tx) =>
      tx.query<{ seq: number; recent: boolean; own: boolean }>(
        `INSERT INTO publications (tenant_id, seq, published_at, txid, reason, method_version,
                                   factor_set_ids, run_hash)
         VALUES (app_tenant(), 99, '2001-01-01', '1', 'shipment', 'test', '{}', 'test')
         RETURNING seq, published_at > now() - interval '1 minute' AS recent,
                   txid = pg_current_xact_id() AS own`,
      ),
    );
    expect(rows[0]).toEqual({ seq: 1, recent: true, own: true });
  });

  const copyEntry = (change: string): string => `
    INSERT INTO ledger_entries
    SELECT (jsonb_populate_record(e, jsonb_build_object('id', uuidv7()) || ${change})).*
      FROM ledger_entries e WHERE supersedes_id IS NULL`;

  it("a closed publication takes no more entries", async () => {
    const { tenant } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    await saveShipment(app, tenant, shipment({ origin: "Bremen" }));
    // A leg without entries yet, so that only the closed publication stands in the way.
    const addToOld = (tx: { query: (sql: string) => Promise<unknown> }): Promise<unknown> =>
      tx.query(`
        WITH l AS (INSERT INTO legs (tenant_id, shipment_id, reference)
                   SELECT tenant_id, id, 'late' FROM shipments RETURNING *),
             r AS (INSERT INTO leg_revisions (tenant_id, leg_id, shipment_revision_id, position,
                          mode, category, activity_date, element, element_hash)
                   SELECT o.tenant_id, l.id, o.shipment_revision_id, 2, o.mode, o.category,
                          o.activity_date, o.element, o.element_hash
                     FROM l, (SELECT * FROM leg_revisions LIMIT 1) o RETURNING *)
        INSERT INTO ledger_entries (tenant_id, leg_id, leg_revision_id, seq, status, method_version,
                                    refusal_code, refusal_message)
        SELECT tenant_id, leg_id, id, 1, 'refused', 'test', 'x', 'x' FROM r`);
    await expect(withTenant(app, tenant, addToOld)).rejects.toThrow("this publication is closed");
  });

  it.each([
    ["superseded_once", `jsonb_build_object('seq', 3, 'supersedes_id', e.id)`],
    ["one_first_entry", `jsonb_build_object('seq', 3)`],
  ])("history cannot branch: %s", async (constraint, change) => {
    const { tenant } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    await saveShipment(app, tenant, shipment({ origin: "Bremen" }));
    await expect(
      withTenant(app, tenant, async (tx) => {
        await tx.query(`INSERT INTO publications
            (tenant_id, reason, method_version, factor_set_ids, run_hash)
            VALUES (app_tenant(), 'shipment', 'test', '{}', 'test')`);
        await tx.query(copyEntry(change));
      }),
    ).rejects.toThrow(constraint);
    expect((await emissions(app, tenant)).seq).toBe(2);
  });
});
