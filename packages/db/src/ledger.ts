/** Writing the ledger: calculate first, then publish in one short, serialised step. */
import { calculate, type ChainElement, METHOD_VERSION, runHash } from "@plimsoll/engine";
import pg from "pg";

import { one, type Pool, type Tx, withTenant } from "./client.ts";
import { currentFactorSets, readFactors } from "./factors.ts";

/** A leg to calculate, with the entry that stands for it now. */
export interface Work {
  readonly legId: string;
  readonly legRevisionId: string;
  /** Null when the leg is no longer part of the shipment. */
  readonly element: ChainElement | null;
  readonly current: {
    readonly id: string;
    readonly legRevisionId: string;
    readonly status: string;
    /** What the entry says, for comparing: its result hash, or the refusal. */
    readonly outcome: string | null;
  } | null;
}

export interface Published {
  /** The publication's number, or null when every number already stood. */
  readonly seq: number | null;
  readonly written: number;
  readonly unchanged: number;
  /** One hash over every result of the run, written or not; null when nothing had to run. */
  readonly runHash: string | null;
}

export interface PublishOptions {
  readonly family: string;
  readonly reason: "shipment" | "recalculation";
  readonly actor?: string | null;
}

/**
 * Takes the ledger's lock with its last statements but one, so the lock is held for one insert
 * and the commit, however long the calculation took.
 */
export async function calculateAndPublish(
  tx: Tx,
  work: readonly Work[],
  { family, reason, actor = null }: PublishOptions,
): Promise<Published> {
  const setIds = await currentFactorSets(tx, family);
  const factors = await readFactors(tx, setIds);
  const byCategory = Map.groupBy(factors, (factor) => factor.category);

  const results = work.map((item) => ({
    item,
    result: item.element && calculate(item.element, byCategory.get(item.element.category) ?? []),
  }));
  const entries = results.flatMap(({ item, result }) => {
    const status = !result ? "removed" : result.ok ? "calculated" : "refused";
    const outcome = !result ? null : result.ok ? result.resultHash : result.message;
    const { current } = item;
    if (
      current?.legRevisionId === item.legRevisionId &&
      current.status === status &&
      current.outcome === outcome
    ) {
      return [];
    }
    return [
      {
        leg_id: item.legId,
        leg_revision_id: item.legRevisionId,
        supersedes_id: current?.id ?? null,
        status,
        method_version: METHOD_VERSION,
        ...(result?.ok === true && {
          ttw_kg: result.ttw.co2eKg,
          wtt_kg: result.wtt?.co2eKg ?? null,
          tonne_km: result.tonneKm,
          distance_adjustment: result.distanceAdjustment,
          ttw_factor_id: result.ttw.factor.id,
          wtt_factor_id: result.wtt?.factor.id ?? null,
          quality: result.quality,
          assumptions: result.assumptions,
          input_hash: result.inputHash,
          result_hash: result.resultHash,
        }),
        ...(result?.ok === false && {
          refusal_code: result.code,
          refusal_message: result.message,
        }),
      },
    ];
  });

  const hash = runHash(results.flatMap(({ result }) => (result?.ok === true ? [result] : [])));
  const summary = {
    written: entries.length,
    unchanged: work.length - entries.length,
    runHash: hash,
  };
  if (entries.length === 0) return { seq: null, ...summary };

  const { seq } = await one<{ seq: number }>(
    tx,
    `INSERT INTO publications
            (tenant_id, reason, published_by, method_version, factor_set_ids, run_hash)
     VALUES (app_tenant(), $1, $2, $3, $4, $5) RETURNING seq`,
    [reason, actor, METHOD_VERSION, setIds, hash],
  );
  await tx.query(
    `INSERT INTO ledger_entries
            (tenant_id, seq, leg_id, leg_revision_id, supersedes_id, status, ttw_kg, wtt_kg,
             tonne_km, distance_adjustment, ttw_factor_id, wtt_factor_id, quality, assumptions,
             method_version, input_hash, result_hash, refusal_code, refusal_message)
     SELECT app_tenant(), $1, leg_id, leg_revision_id, supersedes_id, status, ttw_kg, wtt_kg,
            tonne_km, distance_adjustment, ttw_factor_id, wtt_factor_id, quality, assumptions,
            method_version, input_hash, result_hash, refusal_code, refusal_message
       FROM jsonb_populate_recordset(NULL::ledger_entries, $2::jsonb)`,
    [seq, JSON.stringify(entries)],
  );
  return { seq, ...summary };
}

const RACES = new Set(["superseded_once", "one_first_entry"]);

/**
 * Runs work again when another publication replaced the same entry in the meantime. The database
 * notices: an entry can be superseded only once.
 */
export async function retryOnRace<T>(attempt: () => Promise<T>, attempts = 5): Promise<T> {
  for (let left = attempts - 1; ; left -= 1) {
    try {
      return await attempt();
    } catch (error) {
      const raced = error instanceof pg.DatabaseError && RACES.has(error.constraint ?? "");
      if (!raced || left <= 0) throw error;
    }
  }
}

export interface Period {
  /** Half-open activity dates: from `from` up to, not including, `to`. */
  readonly from: string;
  readonly to: string;
}

/** Recalculates every leg in a period with the factor sets in use now. */
export const recalculate = (
  pool: Pool,
  tenantId: string,
  period: Period,
  actor: string | null = null,
): Promise<Published> =>
  retryOnRace(() =>
    withTenant(pool, tenantId, async (tx) => {
      const work = await tx.query<Work>(
        `SELECT e.leg_id AS "legId", r.id AS "legRevisionId", r.element,
                jsonb_build_object('id', e.id, 'legRevisionId', e.leg_revision_id,
                  'status', e.status,
                  'outcome', coalesce(e.result_hash, e.refusal_message)) AS current
           FROM ledger_at((SELECT seq FROM ledger_heads WHERE tenant_id = app_tenant())) e
           JOIN leg_revisions r ON r.tenant_id = e.tenant_id AND r.id = e.leg_revision_id
          WHERE e.status <> 'removed' AND r.activity_date >= $1 AND r.activity_date < $2`,
        [period.from, period.to],
      );
      const family = await tenantFamily(tx);
      return calculateAndPublish(tx, work.rows, { family, reason: "recalculation", actor });
    }),
  );

export const tenantFamily = async (tx: Tx): Promise<string> =>
  (await one<{ factor_family: string }>(tx, "SELECT factor_family FROM tenants")).factor_family;
