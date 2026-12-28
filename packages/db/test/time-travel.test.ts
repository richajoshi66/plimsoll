/**
 * The two ways a past report could change, and the proof that it does not:
 * something superseded later must still count, and a late commit must not slip in behind a report.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  changes,
  createTenant,
  emissions,
  GROUPINGS,
  listPublications,
  listShipments,
  type Pool,
  saveShipment,
  seqAt,
  type Tx,
  withTenant,
} from "../src/index.ts";
import {
  correctFactors,
  leg,
  newTenant,
  pools,
  recalculate,
  shipment,
  withFreshDatabase,
} from "./support/db.ts";

const { app, owner, admin } = pools();

const clock = async (): Promise<string> => {
  const { rows } = await admin.query<{ now: string }>("SELECT clock_timestamp()::text AS now");
  return rows[0]!.now;
};
const totalAt = async (tenant: string, seq: number): Promise<string> =>
  (await emissions(app, tenant, { seq })).total.ttwCo2eKg;

/** Opens a transaction for a tenant and leaves it open, to act out a slow calculation. */
async function openTransaction(pool: Pool, tenant: string): Promise<Tx> {
  const tx = await pool.connect();
  await tx.query("BEGIN");
  await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
  return tx;
}
const publish = (tx: Tx): Promise<unknown> =>
  tx.query(`INSERT INTO publications (tenant_id, reason, method_version, factor_set_ids, run_hash)
            VALUES (app_tenant(), 'recalculation', 'test', '{}', 'test')`);

/** Waits until some connection is waiting for a lock that `holder` has. */
async function untilBlockedBy(holder: Tx): Promise<void> {
  const { rows } = await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
  await expect
    .poll(async () => {
      const { rowCount } = await admin.query(
        "SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid))",
        [rows[0]!.pid],
      );
      return rowCount;
    })
    .toBeGreaterThan(0);
}

describe("an entry superseded today", () => {
  it("still counts in the total as of last month", async () => {
    const { tenant, family } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    const lastMonth = await clock();
    await correctFactors(owner, family, "0.2");
    await recalculate(app, tenant, { from: "2025-01-01", to: "2026-01-01" });

    expect(await totalAt(tenant, await seqAt(app, tenant, lastMonth))).toBe("100.000000");
    expect(await totalAt(tenant, await seqAt(app, tenant, await clock()))).toBe("200.000000");

    // The blueprint's current view, "not superseded", combined with a date filter loses it.
    const naive = await withTenant(app, tenant, (tx) =>
      tx.query<{ kg: string | null }>(
        `SELECT sum(ttw_kg)::text AS kg FROM ledger_entries e
           JOIN publications p USING (tenant_id, seq)
          WHERE p.published_at <= $1
            AND NOT EXISTS (SELECT 1 FROM ledger_entries n WHERE n.supersedes_id = e.id)`,
        [lastMonth],
      ),
    );
    expect(naive.rows[0]?.kg).toBeNull();
  });
});

describe("a calculation that commits after a report was read", () => {
  it("does change the past when rows carry recorded_at DEFAULT now()", async () => {
    // The design this project rejects, kept here to show the failure is real.
    await withFreshDatabase(admin, async (db) => {
      await db.query(
        "CREATE TABLE naive (kg integer NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now())",
      );
      const slow = await db.connect();
      await slow.query("BEGIN");
      await slow.query("SELECT now()");
      const moment = await clock();
      const report = async (): Promise<number> => {
        const { rows } = await db.query<{ kg: number }>(
          "SELECT coalesce(sum(kg), 0)::integer AS kg FROM naive WHERE recorded_at <= $1",
          [moment],
        );
        return rows[0]!.kg;
      };
      const before = await report();
      await slow.query("INSERT INTO naive (kg) VALUES (100)");
      await slow.query("COMMIT");
      slow.release();
      expect([before, await report()]).toEqual([0, 100]);
    });
  });

  it("gets a later number and a later time, however early it started", async () => {
    const { tenant } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    const slow = await openTransaction(app, tenant);
    await slow.query("SELECT now()");
    const moment = await clock();
    const before = await seqAt(app, tenant, moment);
    await publish(slow);
    await slow.query("COMMIT");
    slow.release();
    expect(before).toBe(1);
    expect(await seqAt(app, tenant, moment)).toBe(1);
    expect(await seqAt(app, tenant, await clock())).toBe(2);
  });

  it("is waited for when it already has its time but has not committed", async () => {
    const { tenant } = await newTenant(owner);
    const slow = await openTransaction(app, tenant);
    await publish(slow);
    const moment = await clock();
    const answer = seqAt(app, tenant, moment);
    await untilBlockedBy(slow);
    await slow.query("COMMIT");
    slow.release();
    expect(await answer).toBe(1);
    expect(await seqAt(app, tenant, moment)).toBe(1);
  });

  it("takes its time after the wait for the lock, also when the holder gives up", async () => {
    const { tenant } = await newTenant(owner);
    const first = await openTransaction(app, tenant);
    await publish(first);
    const second = await openTransaction(app, tenant);
    const waiting = publish(second);
    await untilBlockedBy(first);
    const moment = await clock();
    await first.query("ROLLBACK");
    first.release();
    await waiting;
    await second.query("COMMIT");
    second.release();
    // The second publication was requested before `moment` but made after it.
    expect(await seqAt(app, tenant, moment)).toBe(0);
  });

  it("does not hold up reports pinned to a number", async () => {
    const { tenant } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    const slow = await openTransaction(app, tenant);
    await publish(slow);
    expect((await emissions(app, tenant)).seq).toBe(1);
    await slow.query("ROLLBACK");
    slow.release();
  });

  it("cannot be asked about the future", async () => {
    const { tenant } = await newTenant(owner);
    await expect(seqAt(app, tenant, "2999-01-01T00:00:00Z")).rejects.toThrow("no future");
  });
});

describe("publications", () => {
  it("under load have no gaps, rising times, and never alter a report already read", async () => {
    const { tenant } = await newTenant(owner);
    const seen = new Map<number, string>();
    let writing = true;
    const reader = async (): Promise<void> => {
      while (writing) {
        const { seq, total } = await emissions(app, tenant);
        const known = seen.get(seq);
        if (known !== undefined) expect(total.ttwCo2eKg).toBe(known);
        seen.set(seq, total.ttwCo2eKg);
      }
    };
    const readers = [reader(), reader()];
    await Promise.all(
      Array.from({ length: 6 }, async (_, writer) => {
        for (let i = 1; i <= 8; i += 1) {
          const externalId = `S-${writer % 3}`; // two writers per shipment, so they do collide
          await saveShipment(
            app,
            tenant,
            shipment({ externalId, legs: [leg("1", `${writer * 10 + i}`)] }),
          );
        }
      }),
    );
    writing = false;
    await Promise.all(readers);
    for (const [seq, total] of seen) expect(await totalAt(tenant, seq)).toBe(total);

    const { rows } = await withTenant(app, tenant, (tx) =>
      tx.query<{ gapless: boolean; rising: boolean; n: number }>(
        `SELECT max(seq) = count(*) AS gapless, count(*)::integer AS n,
                count(*) = count(DISTINCT published_at) AND bool_and(ok) AS rising
           FROM (SELECT seq, published_at,
                        published_at > lag(published_at, 1, '-infinity') OVER (ORDER BY seq) AS ok
                   FROM publications) p`,
      ),
    );
    expect(rows[0]).toEqual({ gapless: true, rising: true, n: 48 });
  });

  it("racing recalculations retry instead of branching the history", async () => {
    const { tenant, family } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    await correctFactors(owner, family, "0.3");
    const year = { from: "2025-01-01", to: "2026-01-01" };
    const runs = await Promise.all(Array.from({ length: 4 }, () => recalculate(app, tenant, year)));
    expect(runs.map((run) => run.written).sort()).toEqual([0, 0, 0, 1]);
    expect(await totalAt(tenant, 2)).toBe("300.000000");
  });
});

describe("a shipment saved while something else publishes", () => {
  it("is calculated again on top of what was published", async () => {
    const { tenant } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    const other = await openTransaction(app, tenant);
    await publish(other);
    // This save has read entry 1 as the current one, and waits for the lock.
    const saving = saveShipment(app, tenant, shipment({ legs: [leg("1", "20")] }));
    await untilBlockedBy(other);
    await other.query(`
      INSERT INTO ledger_entries
      SELECT (jsonb_populate_record(e, jsonb_build_object(
               'id', uuidv7(), 'seq', 2, 'supersedes_id', e.id))).* FROM ledger_entries e`);
    await other.query("COMMIT");
    other.release();
    expect((await saving).seq).toBe(3);
    expect(await totalAt(tenant, 2)).toBe("100.000000");
    expect(await totalAt(tenant, 3)).toBe("200.000000");
  });
});

describe("any history", () => {
  /** A leg: its tonnes, the month it moved in, and what factors there are for it. */
  const anyLeg = fc.record({
    tonnes: fc.integer({ min: 1, max: 9 }),
    month: fc.constantFrom("2025-05", "2025-06"),
    category: fc.constantFrom("lorry", "lorry", "burnt-only", "unknown"),
  });
  const step = fc.record({
    customer: fc.constantFrom("C-1", "C-2"),
    legs: fc.array(fc.option(anyLeg), { minLength: 3, maxLength: 3 }),
  });

  it("keeps every past total, and every pair of reports is explained exactly", async () => {
    const { family } = await newTenant(owner);
    await fc.assert(
      fc.property(fc.array(step, { minLength: 1, maxLength: 6 }), async (steps) => {
        const tenant = await createTenant(owner, "Property", family);
        // A model kept outside the database: the total after each publication.
        const model: number[] = [0];
        for (const { customer, legs } of steps) {
          const input = legs.flatMap((one, i) =>
            one
              ? [
                  leg(`${i}`, `${one.tonnes}`, {
                    activityDate: `${one.month}-15`,
                    category: `synthetic/${one.category}`,
                  }),
                ]
              : [],
          );
          const { seq } = await saveShipment(
            app,
            tenant,
            shipment({ legs: input, customer: { externalId: customer, name: customer } }),
          );
          const total = legs.reduce(
            (sum, one) => sum + (one && one.category !== "unknown" ? one.tonnes * 10 : 0),
            0,
          );
          if (seq !== null) model[seq] = total;
          for (const [past, expected] of model.entries()) {
            expect(await totalAt(tenant, past)).toBe(`${expected}.000000`);
          }
        }
        for (const seq of model.keys()) {
          for (const groupBy of GROUPINGS) {
            const [fast, slow] = await Promise.all(
              (["summaries", "entries"] as const).map((source) =>
                emissions(app, tenant, { seq, groupBy, source }),
              ),
            );
            expect(fast).toEqual(slow);
          }
        }
        for (const [from, before] of model.entries()) {
          const { ttwDeltaKg, changedLegs, summary } = await changes(app, tenant, from, "latest");
          expect(ttwDeltaKg).toBe(`${model.at(-1)! - before}.000000`);
          expect(summary.reduce((sum, line) => sum + line.legs, 0)).toBe(changedLegs);
          expect(summary.reduce((sum, line) => sum + Number(line.ttwDeltaKg), 0)).toBe(
            Number(ttwDeltaKg),
          );
        }
        // The history shows each total as the report of that publication does.
        const history = await listPublications(app, tenant);
        expect(history.map(({ seq }) => seq)).toEqual([...model.keys()].slice(1).reverse());
        for (const { seq, total } of history) {
          const { ttwCo2eKg, wtwCo2eKg, legs, refused } = (await emissions(app, tenant, { seq }))
            .total;
          expect(total).toEqual({ ttwCo2eKg, wtwCo2eKg, legs, refused });
        }
        // The shipments behind a group add up to the group.
        for (const seq of model.keys()) {
          const report = await emissions(app, tenant, { seq });
          for (const { key, ttwCo2eKg, wtwCo2eKg, legs } of report.groups) {
            const { shipments } = await listShipments(app, tenant, { seq, customer: key });
            // This history has one shipment, so its row is the group.
            expect(shipments).toMatchObject([{ ttwCo2eKg, wtwCo2eKg, legs }]);
          }
          const all = await listShipments(app, tenant, { seq });
          expect(all.shipments).toHaveLength(report.groups.length);
        }
        // A second way to say "current as of": the last entry of each leg.
        const { rows } = await withTenant(app, tenant, (tx) =>
          tx.query<{ same: boolean }>(
            `SELECT NOT EXISTS (
               SELECT 1 FROM publications p CROSS JOIN LATERAL (
                 (SELECT id FROM ledger_at(p.seq) EXCEPT SELECT id FROM (
                    SELECT DISTINCT ON (leg_id) id FROM ledger_entries
                     WHERE seq <= p.seq ORDER BY leg_id, seq DESC) last)
                 UNION ALL
                 (SELECT id FROM (SELECT DISTINCT ON (leg_id) id FROM ledger_entries
                     WHERE seq <= p.seq ORDER BY leg_id, seq DESC) last
                  EXCEPT SELECT id FROM ledger_at(p.seq))) d) AS same`,
          ),
        );
        expect(rows[0]?.same).toBe(true);
      }),
      { numRuns: 25 },
    );
  });
});
