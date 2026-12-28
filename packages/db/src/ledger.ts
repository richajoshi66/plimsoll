/** Writing the ledger: calculate first, then publish in one short, serialised step. */
import {
  calculate,
  type ChainElement,
  type Factor,
  METHOD_VERSION,
  runHashOf,
} from "@plimsoll/engine";
import pg from "pg";

import { one, type Tx } from "./client.ts";
import { currentFactorSets, readFactors } from "./factors.ts";
import { emit } from "./webhooks.ts";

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
  /** Legs of this run without a factor that fits. */
  readonly refused: number;
  /** One hash over every result of the run, written or not; null when nothing had to run. */
  readonly runHash: string | null;
}

/** Who asked for a change: a person, or a program with a key of its own. */
export interface Actor {
  readonly userId: string | null;
  readonly keyId: string | null;
}
export const NOBODY: Actor = { userId: null, keyId: null };

export interface PublishOptions {
  readonly family: string;
  readonly reason: "shipment" | "recalculation" | "import";
  readonly actor?: Actor;
}

/** What the engine says about a leg, beside what the ledger says now. */
export interface Evaluated {
  readonly item: Work;
  readonly resultHash: string | null;
  /** The entry to write; null when the standing one is still right. */
  readonly entry: Readonly<Record<string, unknown>> | null;
}

export function evaluate(work: readonly Work[], factors: readonly Factor[]): Evaluated[] {
  const byCategory = Map.groupBy(factors, (factor) => factor.category);
  return work.map((item) => {
    const { element, current } = item;
    const result = element && calculate(element, byCategory.get(element.category) ?? []);
    const resultHash = result?.ok === true ? result.resultHash : null;
    const status = !result ? "removed" : result.ok ? "calculated" : "refused";
    const outcome = result?.ok === false ? result.message : resultHash;
    if (
      current?.legRevisionId === item.legRevisionId &&
      current.status === status &&
      current.outcome === outcome
    ) {
      return { item, resultHash, entry: null };
    }
    const entry = {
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
    };
    return { item, resultHash, entry };
  });
}

/** Every column of an entry except the tenant and the publication number. */
export const ENTRY_COLUMNS = `leg_id, leg_revision_id, supersedes_id, status, ttw_kg, wtt_kg,
  tonne_km, distance_adjustment, ttw_factor_id, wtt_factor_id, quality, assumptions,
  method_version, input_hash, result_hash, refusal_code, refusal_message`;

/** Takes the ledger's lock, which is then held until the commit. */
export async function insertPublication(
  tx: Tx,
  publication: {
    readonly reason: PublishOptions["reason"];
    readonly actor: Actor;
    readonly setIds: readonly string[];
    readonly runHash: string;
  },
): Promise<number> {
  const { reason, actor, setIds, runHash: hash } = publication;
  const { seq } = await one<{ seq: number }>(
    tx,
    `INSERT INTO publications
            (tenant_id, reason, published_by, published_by_key, method_version, factor_set_ids,
             run_hash)
     VALUES (app_tenant(), $1, $2, $3, $4, $5, $6) RETURNING seq`,
    [reason, actor.userId, actor.keyId, METHOD_VERSION, setIds, hash],
  );
  return seq;
}

/**
 * Takes the ledger's lock with its last statements but one, so the lock is held for one insert
 * and the commit, however long the calculation took.
 */
export async function calculateAndPublish(
  tx: Tx,
  work: readonly Work[],
  { family, reason, actor = NOBODY }: PublishOptions,
): Promise<Published> {
  const setIds = await currentFactorSets(tx, family);
  const results = evaluate(work, await readFactors(tx, setIds));
  const entries = results.flatMap(({ entry }) => (entry ? [entry] : []));
  const hash = runHashOf(results.flatMap(({ resultHash }) => (resultHash ? [resultHash] : [])));
  const summary = {
    written: entries.length,
    unchanged: work.length - entries.length,
    refused: results.filter(({ item, resultHash }) => item.element && !resultHash).length,
    runHash: hash,
  };
  if (entries.length === 0) return { seq: null, ...summary };
  const seq = await insertPublication(tx, { reason, actor, setIds, runHash: hash });
  await tx.query(
    `INSERT INTO ledger_entries (tenant_id, seq, ${ENTRY_COLUMNS})
     SELECT app_tenant(), $1, ${ENTRY_COLUMNS}
       FROM jsonb_populate_recordset(NULL::ledger_entries, $2::jsonb)`,
    [seq, JSON.stringify(entries)],
  );
  await emit(tx, "publication.created", { seq, reason, legs: entries.length });
  return { seq, ...summary };
}

const RACES = new Set(["superseded_once", "one_first_entry"]);

/**
 * Runs work again when another publication replaced the same entry in the meantime, which the
 * database notices because an entry can be superseded only once, or when two senders deadlock.
 */
export async function retryOnRace<T>(attempt: () => Promise<T>, attempts = 5): Promise<T> {
  for (let left = attempts - 1; ; left -= 1) {
    try {
      return await attempt();
    } catch (error) {
      const raced =
        error instanceof pg.DatabaseError &&
        (RACES.has(error.constraint ?? "") || error.code === "40P01");
      if (!raced || left <= 0) throw error;
    }
  }
}

export const tenantFamily = async (tx: Tx): Promise<string> =>
  (await one<{ factor_family: string }>(tx, "SELECT factor_family FROM tenants")).factor_family;
