/**
 * Recalculating a period: calculated in chunks, published in one piece. A report therefore sees
 * all of a factor correction or none of it, however long the calculation took.
 */
import { runHashOf } from "@plimsoll/engine";

import { one, type Pool, type Tx, withTenant } from "./client.ts";
import { currentFactorSets, readFactors } from "./factors.ts";
import type { JobHandler } from "./jobs.ts";
import {
  type Actor,
  ENTRY_COLUMNS,
  evaluate,
  insertPublication,
  NOBODY,
  tenantFamily,
  type Work,
} from "./ledger.ts";
import { emit } from "./webhooks.ts";

export const RUN_STATUSES = ["queued", "running", "succeeded", "failed"] as const;

export interface Period {
  /** Half-open activity dates: from `from` up to, not including, `to`. */
  readonly from: string;
  readonly to: string;
}

export interface CalcRun extends Period {
  readonly id: string;
  readonly status: (typeof RUN_STATUSES)[number];
  readonly factorSetIds: readonly string[];
  readonly calculated: number;
  readonly written: number;
  /** The publication this made; null when nothing changed, or not finished. */
  readonly seq: number | null;
  /** One hash over every result of the period. The same inputs give the same hash. */
  readonly runHash: string | null;
  readonly error: string | null;
}

/** Each pass repeats only for legs that changed meanwhile, so more than two are unlikely. */
const MAX_PASSES = 5;

export const startCalcRun = (
  pool: Pool,
  tenantId: string,
  { from, to }: Period,
  actor: Actor = NOBODY,
): Promise<string> =>
  withTenant(pool, tenantId, async (tx) => {
    const setIds = await currentFactorSets(tx, await tenantFamily(tx));
    const { id } = await one<{ id: string }>(
      tx,
      `INSERT INTO calc_runs (tenant_id, period_from, period_to, factor_set_ids, requested_by,
                              requested_by_key)
       VALUES (app_tenant(), $1, $2, $3, $4, $5) RETURNING id`,
      [from, to, setIds, actor.userId, actor.keyId],
    );
    await tx.query("SELECT enqueue_job('calc_run', $1)", [id]);
    return id;
  });

export const readCalcRun = (pool: Pool, tenantId: string, id: string): Promise<CalcRun | null> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rows } = await tx.query<CalcRun>(
      `SELECT id, period_from AS "from", period_to AS "to", status,
              factor_set_ids AS "factorSetIds", calculated, written, seq, run_hash AS "runHash",
              error
         FROM calc_runs WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  });

interface RunRow {
  period_from: string;
  period_to: string;
  factor_set_ids: string[];
  requested_by: string | null;
  requested_by_key: string | null;
  status: string;
  pass: number;
  last_leg_id: string | null;
}

/** `chunk` is the number of legs looked at per transaction. */
export const calcRunJob = (chunk = 2000): JobHandler => ({
  step: (pool, tenantId, id) =>
    withTenant(pool, tenantId, async (tx) => {
      // The row lock keeps out a second worker that got the job after a lease ran out.
      const run = await one<RunRow>(tx, "SELECT * FROM calc_runs WHERE id = $1 FOR UPDATE", [id]);
      if (run.status === "succeeded") return "done";
      const read = await calculateChunk(tx, id, run, chunk);
      return read === chunk ? "more" : publishRun(tx, id, run);
    }),
  giveUp: (pool, tenantId, id) =>
    withTenant(pool, tenantId, async (tx) => {
      await tx.query("DELETE FROM calc_results WHERE run_id = $1", [id]);
      const { rowCount } = await tx.query(
        `UPDATE calc_runs SET status = 'failed', finished_at = now(),
                error = 'the calculation failed repeatedly and nothing was published'
          WHERE id = $1 AND status <> 'succeeded'`,
        [id],
      );
      if (rowCount) await emit(tx, "calc_run.finished", { id, status: "failed" });
    }),
});

async function calculateChunk(tx: Tx, id: string, run: RunRow, chunk: number): Promise<number> {
  // A fixed number of legs in the order of their index, whether or not they are in the period, so
  // that a chunk costs the same however large the ledger is. Left to its estimates the planner may
  // collect and sort all legs instead, for every chunk.
  await tx.query("SET LOCAL enable_bitmapscan = off");
  const { rows: scanned } = await tx.query<{ id: string }>(
    `SELECT id FROM legs WHERE $1::uuid IS NULL OR id > $1 ORDER BY id LIMIT $2`,
    [run.last_leg_id, chunk],
  );
  const { rows: work } = await tx.query<Work>(
    `SELECT l.id AS "legId", r.id AS "legRevisionId", r.element,
            jsonb_build_object('id', e.id, 'legRevisionId', e.leg_revision_id, 'status', e.status,
              'outcome', coalesce(e.result_hash, e.refusal_message)) AS current
       FROM unnest($3::uuid[]) l (id)
       CROSS JOIN LATERAL (SELECT * FROM ledger_entries
                            WHERE tenant_id = app_tenant() AND leg_id = l.id
                            ORDER BY seq DESC LIMIT 1) e
       CROSS JOIN LATERAL (SELECT * FROM leg_revisions
                            WHERE tenant_id = app_tenant() AND id = e.leg_revision_id
                           OFFSET 0) r
      WHERE e.status <> 'removed' AND r.activity_date >= $1 AND r.activity_date < $2`,
    [run.period_from, run.period_to, scanned.map((leg) => leg.id)],
  );
  const results = evaluate(work, await readFactors(tx, run.factor_set_ids));
  await tx.query(
    `INSERT INTO calc_results (tenant_id, run_id, leg_id, supersedes_id, result_hash, entry)
     SELECT app_tenant(), $1, leg_id, supersedes_id, result_hash, entry
       FROM jsonb_to_recordset($2::jsonb)
         AS r (leg_id uuid, supersedes_id uuid, result_hash text, entry jsonb)`,
    [
      id,
      JSON.stringify(
        results.map(({ item, resultHash, entry }) => ({
          leg_id: item.legId,
          supersedes_id: item.current?.id,
          result_hash: resultHash,
          entry,
        })),
      ),
    ],
  );
  await tx.query(
    `UPDATE calc_runs SET status = 'running', calculated = calculated + $2,
            last_leg_id = coalesce($3, last_leg_id) WHERE id = $1`,
    [id, work.length, scanned.at(-1)?.id ?? null],
  );
  return scanned.length;
}

const STALE = `EXISTS (SELECT 1 FROM ledger_entries n
                        WHERE n.tenant_id = c.tenant_id AND n.supersedes_id = c.supersedes_id)`;

async function publishRun(tx: Tx, id: string, run: RunRow): Promise<"more" | "done"> {
  const hashes = await tx.query<{ hash: string }>(
    "SELECT result_hash AS hash FROM calc_results WHERE run_id = $1 AND result_hash IS NOT NULL",
    [id],
  );
  const runHash = runHashOf(hashes.rows.map((row) => row.hash));

  // From here on nobody else can publish, so what is current now stays current until the commit.
  await tx.query("SELECT lock_ledger()");
  const { changed, stale } = await one<{ changed: number; stale: number }>(
    tx,
    `SELECT (count(*) FILTER (WHERE entry IS NOT NULL AND NOT stale))::integer AS changed,
            (count(*) FILTER (WHERE stale))::integer AS stale
       FROM (SELECT entry, ${STALE} AS stale FROM calc_results c WHERE run_id = $1) s`,
    [id],
  );
  let seq: number | null = null;
  if (changed > 0) {
    seq = await insertPublication(tx, {
      reason: "recalculation",
      actor: { userId: run.requested_by, keyId: run.requested_by_key },
      setIds: run.factor_set_ids,
      runHash,
    });
    await tx.query(
      `INSERT INTO ledger_entries (tenant_id, seq, ${ENTRY_COLUMNS})
       SELECT app_tenant(), $2, ${ENTRY_COLUMNS.replace(/\w+/g, "(e).$&")}
         FROM (SELECT jsonb_populate_record(NULL::ledger_entries, entry) AS e
                 FROM calc_results c
                WHERE run_id = $1 AND entry IS NOT NULL AND NOT ${STALE} OFFSET 0) x`,
      [id, seq],
    );
    await emit(tx, "publication.created", { seq, reason: "recalculation", legs: changed });
  }
  await tx.query("DELETE FROM calc_results WHERE run_id = $1", [id]);

  // A shipment corrected in the meantime was calculated then, perhaps with the older factors.
  // Another pass finds out; it writes only what differs.
  const again = stale > 0 && run.pass < MAX_PASSES;
  await tx.query(
    `UPDATE calc_runs SET written = written + $2, seq = coalesce($3, seq), run_hash = $4,
            status = CASE WHEN $5 THEN 'running' ELSE 'succeeded' END,
            finished_at = CASE WHEN $5 THEN NULL ELSE now() END,
            pass = pass + $5::integer, last_leg_id = CASE WHEN $5 THEN NULL ELSE last_leg_id END,
            calculated = CASE WHEN $5 THEN 0 ELSE calculated END
      WHERE id = $1`,
    [id, changed, seq, runHash, again],
  );
  if (again) return "more";
  await emit(tx, "calc_run.finished", { id, status: "succeeded" });
  return "done";
}
