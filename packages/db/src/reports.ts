/** Reading the ledger. Every report is pinned to one publication number and returns it. */
import { decimal, Rational, sumKg, toFixedHalfEven } from "@plimsoll/engine";
import pg from "pg";

import { one, type Pool, type Tx, withTenant } from "./client.ts";
import { LedgerError } from "./errors.ts";

export const GROUPINGS = ["customer", "lane", "mode", "month"] as const;
export type Grouping = (typeof GROUPINGS)[number];

export interface Totals {
  readonly ttwCo2eKg: string;
  /** Null unless every leg was calculated with both stages: a part is never shown as a total. */
  readonly wtwCo2eKg: string | null;
  readonly tonneKm: string;
  /** Grams per tonne-km, from the total. Null without a total or without any transport. */
  readonly intensityG: string | null;
  readonly legs: number;
  readonly refused: number;
  readonly withoutFuelProduction: number;
}

/**
 * The "total GHG emission intensity" of a report: GLEC Framework v3.0, Section 2, Chapter 1. Hub
 * operations count in the total (Section 1, Chapter 2) and have no tonne-km of their own.
 */
export function intensityOf(wtwCo2eKg: string | null, tonneKm: string): string | null {
  const activity = decimal(tonneKm);
  if (wtwCo2eKg === null || !activity.isPositive()) return null;
  return toFixedHalfEven(decimal(wtwCo2eKg).mul(Rational.of(1000n)).div(activity), 2);
}

export interface EmissionsReport {
  readonly seq: number;
  /** When that publication was made; null for an empty ledger. */
  readonly publishedAt: string | null;
  readonly total: Totals;
  readonly groups: readonly (Totals & { readonly key: string; readonly label: string })[];
}

export interface EmissionsQuery {
  /** A publication number from an earlier report, or `latest`. */
  readonly seq?: number | "latest";
  readonly groupBy?: Grouping;
  readonly from?: string;
  readonly to?: string;
  /** Tests compare the two. By default the summaries answer whenever they can. */
  readonly source?: "summaries" | "entries";
}

/** The names come from this table, never from the caller, because they are placed in the SQL. */
const GROUP_SQL: Record<Grouping, readonly [key: string, label: string]> = {
  customer: ["c.external_id", "c.name"],
  lane: ["s.origin || ' > ' || s.destination", "s.origin || ' > ' || s.destination"],
  mode: ["r.mode", "r.mode"],
  month: ["to_char(r.activity_date, 'YYYY-MM')", "to_char(r.activity_date, 'YYYY-MM')"],
};

const ISO = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;
export const isoUtc = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', ${ISO})`;

/**
 * Turns a moment into the last publication at that moment. A separate transaction, because it
 * holds the ledger's shared lock and publishers wait for it.
 */
export async function seqAt(pool: Pool, tenantId: string, moment: string): Promise<number> {
  try {
    return await withTenant(
      pool,
      tenantId,
      async (tx) =>
        (await one<{ seq: number }>(tx, "SELECT ledger_seq_at($1) AS seq", [moment])).seq,
    );
  } catch (error) {
    if (error instanceof pg.DatabaseError && error.code === "22023") {
      throw new LedgerError("future_moment", error.message);
    }
    throw error;
  }
}

export async function pin(
  tx: Tx,
  seq: number | "latest",
): Promise<Pick<EmissionsReport, "seq" | "publishedAt">> {
  const { rows } = await tx.query<{ seq: number; published_at: string }>(
    `SELECT seq, ${isoUtc("published_at")} AS published_at FROM publications
      WHERE $1::integer IS NULL OR seq = $1 ORDER BY seq DESC LIMIT 1`,
    [seq === "latest" ? null : seq],
  );
  const [row] = rows;
  if (row) return { seq: row.seq, publishedAt: row.published_at };
  if (seq === "latest" || seq === 0) return { seq: 0, publishedAt: null };
  throw new LedgerError("unknown_publication", `no publication ${seq}`);
}

/** $1 is the publication, $2 and $3 the period. Exported so that its plan can be measured. */
export function emissionsSql(groupBy: Grouping): string {
  const [key, label] = GROUP_SQL[groupBy];
  return `SELECT ${key} AS key, ${label} AS label, grouping(${key}) = 1 AS whole,
              coalesce(sum(e.ttw_kg), 0.000000)::text AS "ttwCo2eKg",
              CASE WHEN count(*) > 0 AND count(e.wtt_kg) = count(*)
                   THEN sum(e.ttw_kg + e.wtt_kg)::text END AS "wtwCo2eKg",
              coalesce(sum(e.tonne_km), 0.0000)::text AS "tonneKm",
              count(*)::integer AS legs,
              (count(*) FILTER (WHERE e.status = 'refused'))::integer AS refused,
              (count(*) FILTER (WHERE e.status = 'calculated' AND e.wtt_kg IS NULL))::integer
                AS "withoutFuelProduction"
         FROM ledger_at($1) e
         JOIN leg_revisions r ON r.tenant_id = e.tenant_id AND r.id = e.leg_revision_id
         JOIN shipment_revisions s
           ON s.tenant_id = r.tenant_id AND s.id = r.shipment_revision_id
         JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
        WHERE e.status <> 'removed'
          AND ($2::date IS NULL OR r.activity_date >= $2)
          AND ($3::date IS NULL OR r.activity_date < $3)
        GROUP BY GROUPING SETS ((${key}, ${label}), ())
        ORDER BY sum(e.ttw_kg) DESC NULLS LAST, key`;
}

/** The same answer from the summaries. $2 and $3 must be the first day of a month, or null. */
export function summarySql(groupBy: Grouping): string {
  const dimension = groupBy === "month" ? "mode" : groupBy;
  const key = groupBy === "month" ? "to_char(d.month, 'YYYY-MM')" : "d.key";
  return `
      SELECT g.*, coalesce(c.name, g.key) AS label FROM (
        SELECT ${key} AS key, grouping(${key}) = 1 AS whole,
               coalesce(sum(d.ttw_kg), 0)::numeric(30,6)::text AS "ttwCo2eKg",
               CASE WHEN sum(d.legs) > 0 AND sum(d.refused) = 0 AND sum(d.without_wtt) = 0
                    THEN sum(d.ttw_kg + d.wtt_kg)::numeric(30,6)::text END AS "wtwCo2eKg",
               coalesce(sum(d.tonne_km), 0)::numeric(30,4)::text AS "tonneKm",
               coalesce(sum(d.legs), 0)::integer AS legs,
               coalesce(sum(d.refused), 0)::integer AS refused,
               coalesce(sum(d.without_wtt), 0)::integer AS "withoutFuelProduction",
               sum(d.ttw_kg) AS size
          FROM rollup_deltas d
         WHERE d.dimension = '${dimension}' AND d.seq <= $1
           AND ($2::date IS NULL OR d.month >= $2) AND ($3::date IS NULL OR d.month < $3)
         GROUP BY GROUPING SETS ((${key}), ())
        HAVING sum(d.legs) > 0 OR grouping(${key}) = 1) g
        LEFT JOIN customers c ON '${dimension}' = 'customer' AND c.external_id = g.key
       ORDER BY size DESC NULLS LAST, key`;
}

const startsMonth = (day: string | undefined): boolean => day === undefined || day.endsWith("-01");

export const emissions = (
  pool: Pool,
  tenantId: string,
  { seq = "latest", groupBy = "customer", from, to, source = "summaries" }: EmissionsQuery = {},
): Promise<EmissionsReport> =>
  withTenant(pool, tenantId, async (tx) => {
    const pinned = await pin(tx, seq);
    const summarised = source === "summaries" && startsMonth(from) && startsMonth(to);
    const sql = summarised ? summarySql(groupBy) : emissionsSql(groupBy);
    // One statement for groups and total, so they cannot disagree.
    const { rows } = await tx.query<
      Omit<Totals, "intensityG"> & {
        readonly key: string;
        readonly label: string;
        readonly whole: boolean;
      }
    >(sql, [pinned.seq, from ?? null, to ?? null]);
    const strip = (row: (typeof rows)[number]): EmissionsReport["groups"][number] => ({
      key: row.key,
      label: row.label,
      ttwCo2eKg: row.ttwCo2eKg,
      wtwCo2eKg: row.wtwCo2eKg,
      tonneKm: row.tonneKm,
      intensityG: intensityOf(row.wtwCo2eKg, row.tonneKm),
      legs: row.legs,
      refused: row.refused,
      withoutFuelProduction: row.withoutFuelProduction,
    });
    const whole = rows.find((row) => row.whole);
    if (!whole) throw new Error("the grand total is missing");
    const { key: _key, label: _label, ...total } = strip(whole);
    return { ...pinned, total, groups: rows.filter((row) => !row.whole).map(strip) };
  });

export const CAUSES = [
  "added",
  "removed",
  "activity_corrected",
  "factor_changed",
  "method_changed",
  "shipment_details_changed",
] as const;
export type Cause = (typeof CAUSES)[number];

export interface Change {
  readonly shipmentId: string;
  readonly shipment: string;
  readonly leg: string;
  readonly causes: readonly Cause[];
  readonly before: ChangeSide | null;
  readonly after: ChangeSide | null;
  /** After minus before, fuel burnt. A leg without a number counts as zero. */
  readonly ttwDeltaKg: string;
}

export interface ChangeSide {
  readonly status: string;
  readonly ttwCo2eKg: string | null;
  readonly wttCo2eKg: string | null;
  readonly ttwFactorId: string | null;
  readonly wttFactorId: string | null;
  readonly methodVersion: string;
}

export interface ChangeReport {
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly changedLegs: number;
  readonly ttwDeltaKg: string;
  /** Every changed leg in exactly one line, so the lines add up to the two figures above. */
  readonly summary: readonly {
    readonly causes: readonly Cause[];
    readonly legs: number;
    readonly ttwDeltaKg: string;
  }[];
  /** The largest changes first, at most `limit` of them. */
  readonly changes: readonly Change[];
}

const side = (alias: string): string => `
  CASE WHEN ${alias}.id IS NOT NULL AND ${alias}.status <> 'removed' THEN jsonb_build_object(
    'status', ${alias}.status, 'ttwCo2eKg', ${alias}.ttw_kg::text,
    'wttCo2eKg', ${alias}.wtt_kg::text, 'ttwFactorId', ${alias}.ttw_factor_id,
    'wttFactorId', ${alias}.wtt_factor_id, 'methodVersion', ${alias}.method_version) END`;

/**
 * What changed between two reports, and why. A leg whose entry is the same in both is unchanged
 * by definition, because entries are never edited.
 */
export const changes = (
  pool: Pool,
  tenantId: string,
  from: number | "latest",
  to: number | "latest",
  limit = 100,
): Promise<ChangeReport> =>
  withTenant(pool, tenantId, async (tx) => {
    const start = await pin(tx, from);
    const end = await pin(tx, to);
    const { rows } = await tx.query<
      Change & { summary: ChangeReport["summary"]; changed: number; total: string }
    >(
      `WITH a AS (SELECT * FROM ledger_at($1)), b AS (SELECT * FROM ledger_at($2)),
       pairs AS (
         SELECT coalesce(a.leg_id, b.leg_id) AS leg_id, a.id AS a_id, b.id AS b_id,
                coalesce(a.status, 'removed') = 'removed' AS absent_before,
                coalesce(b.status, 'removed') = 'removed' AS absent_after,
                (a.ttw_factor_id, a.wtt_factor_id) IS DISTINCT FROM
                  (b.ttw_factor_id, b.wtt_factor_id) AS factor,
                a.method_version IS DISTINCT FROM b.method_version AS method,
                a.leg_revision_id AS a_revision, b.leg_revision_id AS b_revision,
                coalesce(b.ttw_kg, 0) - coalesce(a.ttw_kg, 0) AS delta
           FROM a FULL JOIN b ON b.leg_id = a.leg_id
          WHERE a.id IS DISTINCT FROM b.id),
       explained AS (
         SELECT p.*, ra.element_hash IS DISTINCT FROM rb.element_hash AS activity,
                (sa.customer_id, sa.origin, sa.destination) IS DISTINCT FROM
                  (sb.customer_id, sb.origin, sb.destination) AS details
           FROM pairs p
           -- Only a leg with another revision can differ in these, so the rest skip the joins.
           LEFT JOIN leg_revisions ra ON a_revision IS DISTINCT FROM b_revision
                AND ra.tenant_id = app_tenant() AND ra.id = a_revision
           LEFT JOIN leg_revisions rb ON a_revision IS DISTINCT FROM b_revision
                AND rb.tenant_id = app_tenant() AND rb.id = b_revision
           LEFT JOIN shipment_revisions sa
             ON sa.tenant_id = ra.tenant_id AND sa.id = ra.shipment_revision_id
           LEFT JOIN shipment_revisions sb
             ON sb.tenant_id = rb.tenant_id AND sb.id = rb.shipment_revision_id
          WHERE NOT (absent_before AND absent_after)),
       caused AS (
         SELECT *, CASE WHEN absent_before THEN ARRAY['added']
                        WHEN absent_after THEN ARRAY['removed']
                        ELSE array_remove(ARRAY[
                          CASE WHEN activity THEN 'activity_corrected' END,
                          CASE WHEN factor THEN 'factor_changed' END,
                          CASE WHEN method THEN 'method_changed' END,
                          CASE WHEN details THEN 'shipment_details_changed' END], NULL)
                   END AS causes
           FROM explained),
       -- A new revision of the shipment also gives its untouched legs a new entry.
       differing AS MATERIALIZED (SELECT * FROM caused WHERE cardinality(causes) > 0),
       by_cause AS (
         SELECT causes, count(*)::integer AS legs, sum(delta) AS delta
           FROM differing GROUP BY causes),
       whole AS (
         SELECT sum(legs)::integer AS changed, sum(delta)::numeric(30,6)::text AS total,
                jsonb_agg(jsonb_build_object('causes', causes, 'legs', legs,
                            'ttwDeltaKg', delta::numeric(30,6)::text)
                          ORDER BY abs(delta) DESC, causes) AS summary
           FROM by_cause),
       listed AS (SELECT * FROM differing ORDER BY abs(delta) DESC, leg_id LIMIT $3)
       SELECT s.id AS "shipmentId", s.external_id AS shipment, l.reference AS leg,
              ${side("a")} AS before, ${side("b")} AS after,
              p.delta::numeric(20,6)::text AS "ttwDeltaKg",
              p.causes, whole.changed, whole.total, whole.summary
         FROM listed p
         CROSS JOIN whole
         JOIN legs l ON l.tenant_id = app_tenant() AND l.id = p.leg_id
         JOIN shipments s ON s.tenant_id = l.tenant_id AND s.id = l.shipment_id
         LEFT JOIN ledger_entries a ON a.tenant_id = app_tenant() AND a.id = p.a_id
         LEFT JOIN ledger_entries b ON b.tenant_id = app_tenant() AND b.id = p.b_id
        ORDER BY abs(p.delta) DESC, p.leg_id`,
      [start.seq, end.seq, limit],
    );
    return {
      fromSeq: start.seq,
      toSeq: end.seq,
      changedLegs: rows[0]?.changed ?? 0,
      ttwDeltaKg: rows[0]?.total ?? "0.000000",
      summary: rows[0]?.summary ?? [],
      changes: rows.map(
        ({ changed: _changed, total: _total, summary: _summary, ...change }) => change,
      ),
    };
  });

export interface LineageLeg {
  readonly leg: string;
  readonly status: string;
  readonly input: unknown;
  readonly tonneKm: string | null;
  readonly distanceAdjustment: string | null;
  readonly ttw: LineageAmount | null;
  readonly wtt: LineageAmount | null;
  readonly wtwCo2eKg: string | null;
  readonly quality: string | null;
  readonly assumptions: readonly string[];
  readonly refusal: { readonly code: string; readonly message: string } | null;
  readonly methodVersion: string;
  readonly inputHash: string | null;
  readonly resultHash: string | null;
  readonly publishedSeq: number;
  readonly publishedAt: string;
}

export interface LineageAmount {
  readonly co2eKg: string;
  readonly factor: {
    readonly id: string;
    readonly value: string;
    readonly unit: string;
    readonly validFrom: string;
    readonly validTo: string | null;
    readonly sourceRef: string;
    readonly set: Readonly<Record<string, unknown>>;
  };
}

export interface Lineage {
  readonly id: string;
  readonly externalId: string;
  readonly seq: number;
  readonly customer: { readonly externalId: string; readonly name: string };
  readonly origin: string;
  readonly destination: string;
  /** Null unless every leg has a total: a part is never shown as the whole. */
  readonly wtwCo2eKg: string | null;
  readonly legs: readonly LineageLeg[];
}

const amount = (kg: string, f: string, set: string): string => `
  CASE WHEN ${kg} IS NOT NULL THEN jsonb_build_object('co2eKg', ${kg}::text, 'factor',
    jsonb_build_object('id', ${f}.id, 'value', ${f}.value::text, 'unit', ${f}.unit,
      'validFrom', lower(${f}.valid_during), 'validTo', upper(${f}.valid_during),
      'sourceRef', ${f}.source_ref, 'set', ${set}.details)) END`;

/** Everything behind a shipment's numbers. Null when this tenant has no such shipment then. */
export const lineage = (
  pool: Pool,
  tenantId: string,
  shipmentId: string,
  seq: number | "latest" = "latest",
): Promise<Lineage | null> =>
  withTenant(pool, tenantId, async (tx) => {
    const pinned = await pin(tx, seq);
    const { rows } = await tx.query<
      LineageLeg &
        Omit<Lineage, "legs" | "seq" | "id" | "wtwCo2eKg"> & { readonly shipmentId: string }
    >(
      `SELECT sh.id AS "shipmentId", sh.external_id AS "externalId",
              jsonb_build_object('externalId', c.external_id, 'name', c.name) AS customer,
              s.origin, s.destination, l.reference AS leg, e.status, r.element AS input,
              e.tonne_km::text AS "tonneKm", e.distance_adjustment::text AS "distanceAdjustment",
              ${amount("e.ttw_kg", "ft", "st")} AS ttw, ${amount("e.wtt_kg", "fw", "sw")} AS wtt,
              (e.ttw_kg + e.wtt_kg)::text AS "wtwCo2eKg", e.quality,
              coalesce(e.assumptions, '{}') AS assumptions,
              CASE WHEN e.refusal_code IS NOT NULL THEN jsonb_build_object(
                'code', e.refusal_code, 'message', e.refusal_message) END AS refusal,
              e.method_version AS "methodVersion", e.input_hash AS "inputHash",
              e.result_hash AS "resultHash", e.seq AS "publishedSeq",
              ${isoUtc("p.published_at")} AS "publishedAt"
         FROM ledger_at($1) e
         JOIN legs l ON l.tenant_id = e.tenant_id AND l.id = e.leg_id
         JOIN shipments sh ON sh.tenant_id = l.tenant_id AND sh.id = l.shipment_id
         JOIN leg_revisions r ON r.tenant_id = e.tenant_id AND r.id = e.leg_revision_id
         JOIN shipment_revisions s ON s.tenant_id = r.tenant_id AND s.id = r.shipment_revision_id
         JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
         JOIN publications p ON p.tenant_id = e.tenant_id AND p.seq = e.seq
         LEFT JOIN emission_factors ft ON ft.id = e.ttw_factor_id
         LEFT JOIN factor_sets st ON st.id = ft.factor_set_id
         LEFT JOIN emission_factors fw ON fw.id = e.wtt_factor_id
         LEFT JOIN factor_sets sw ON sw.id = fw.factor_set_id
        WHERE sh.id = $2 AND e.status <> 'removed'
        ORDER BY r.position`,
      [pinned.seq, shipmentId],
    );
    const [first] = rows;
    if (!first) return null;
    const totals = rows.flatMap((leg) => (leg.wtwCo2eKg === null ? [] : [leg.wtwCo2eKg]));
    return {
      id: first.shipmentId,
      externalId: first.externalId,
      seq: pinned.seq,
      customer: first.customer,
      origin: first.origin,
      destination: first.destination,
      wtwCo2eKg: totals.length === rows.length ? sumKg(totals) : null,
      legs: rows.map(
        ({
          shipmentId: _id,
          externalId: _externalId,
          customer: _customer,
          origin: _origin,
          destination: _destination,
          ...leg
        }) => leg,
      ),
    };
  });

export interface FactorSetSummary {
  readonly id: string;
  readonly family: string;
  /** False once a corrected edition has replaced it. Old entries still refer to it. */
  readonly current: boolean;
  readonly factors: number;
  readonly details: Readonly<Record<string, unknown>>;
}

/** Shared by all tenants, so no tenant is set. */
export async function factorSets(pool: Pool): Promise<FactorSetSummary[]> {
  const { rows } = await pool.query<FactorSetSummary>(
    `SELECT s.id, s.family, s.details,
            NOT EXISTS (SELECT 1 FROM factor_sets n WHERE n.supersedes_id = s.id) AS current,
            (SELECT count(*)::integer FROM emission_factors f WHERE f.factor_set_id = s.id)
              AS factors
       FROM factor_sets s ORDER BY s.id`,
  );
  return rows;
}
