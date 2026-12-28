/** Reading the ledger. Every report is pinned to one publication number and returns it. */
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
  readonly legs: number;
  readonly refused: number;
  readonly withoutFuelProduction: number;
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
}

/** The names come from this table, never from the caller, because they are placed in the SQL. */
const GROUP_SQL: Record<Grouping, readonly [key: string, label: string]> = {
  customer: ["c.external_id", "c.name"],
  lane: ["s.origin || ' > ' || s.destination", "s.origin || ' > ' || s.destination"],
  mode: ["r.mode", "r.mode"],
  month: ["to_char(r.activity_date, 'YYYY-MM')", "to_char(r.activity_date, 'YYYY-MM')"],
};

const ISO = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;
const isoUtc = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', ${ISO})`;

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

async function pin(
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

export const emissions = (
  pool: Pool,
  tenantId: string,
  { seq = "latest", groupBy = "customer", from, to }: EmissionsQuery = {},
): Promise<EmissionsReport> =>
  withTenant(pool, tenantId, async (tx) => {
    const pinned = await pin(tx, seq);
    const [key, label] = GROUP_SQL[groupBy];
    // One statement for groups and total, so they cannot disagree.
    const { rows } = await tx.query<
      Totals & { readonly key: string; readonly label: string; readonly whole: boolean }
    >(
      `SELECT ${key} AS key, ${label} AS label, grouping(${key}) = 1 AS whole,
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
        ORDER BY sum(e.ttw_kg) DESC NULLS LAST, key`,
      [pinned.seq, from ?? null, to ?? null],
    );
    const strip = ({ whole: _whole, ...row }: (typeof rows)[number]) => row;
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
  /** The largest changes first, at most `limit` of them. The two figures above cover them all. */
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
    const { rows } = await tx.query<Change & { changed: number; total: string }>(
      `WITH a AS (SELECT * FROM ledger_at($1)), b AS (SELECT * FROM ledger_at($2)),
       pairs AS (
         SELECT coalesce(a.leg_id, b.leg_id) AS leg_id,
                coalesce(a.status, 'removed') = 'removed' AS absent_before,
                coalesce(b.status, 'removed') = 'removed' AS absent_after,
                (a.ttw_factor_id, a.wtt_factor_id) IS DISTINCT FROM
                  (b.ttw_factor_id, b.wtt_factor_id) AS factor,
                a.method_version IS DISTINCT FROM b.method_version AS method,
                ra.element_hash IS DISTINCT FROM rb.element_hash AS activity,
                (sa.customer_id, sa.origin, sa.destination) IS DISTINCT FROM
                  (sb.customer_id, sb.origin, sb.destination) AS details,
                coalesce(b.ttw_kg, 0) - coalesce(a.ttw_kg, 0) AS delta,
                ${side("a")} AS before, ${side("b")} AS after
           FROM a FULL JOIN b ON b.leg_id = a.leg_id
           LEFT JOIN leg_revisions ra
             ON ra.tenant_id = a.tenant_id AND ra.id = a.leg_revision_id
           LEFT JOIN leg_revisions rb
             ON rb.tenant_id = b.tenant_id AND rb.id = b.leg_revision_id
           LEFT JOIN shipment_revisions sa
             ON sa.tenant_id = ra.tenant_id AND sa.id = ra.shipment_revision_id
           LEFT JOIN shipment_revisions sb
             ON sb.tenant_id = rb.tenant_id AND sb.id = rb.shipment_revision_id
          WHERE a.id IS DISTINCT FROM b.id)
       SELECT s.id AS "shipmentId", s.external_id AS shipment, l.reference AS leg,
              p.before, p.after, p.delta::numeric(20,6)::text AS "ttwDeltaKg",
              CASE WHEN absent_before THEN ARRAY['added']
                   WHEN absent_after THEN ARRAY['removed']
                   ELSE array_remove(ARRAY[
                     CASE WHEN activity THEN 'activity_corrected' END,
                     CASE WHEN factor THEN 'factor_changed' END,
                     CASE WHEN method THEN 'method_changed' END,
                     CASE WHEN details THEN 'shipment_details_changed' END], NULL) END AS causes,
              (count(*) OVER ())::integer AS changed,
              (sum(p.delta) OVER ())::numeric(20,6)::text AS total
         FROM pairs p
         JOIN legs l ON l.tenant_id = app_tenant() AND l.id = p.leg_id
         JOIN shipments s ON s.tenant_id = l.tenant_id AND s.id = l.shipment_id
        WHERE NOT (absent_before AND absent_after)
          -- A new revision of the shipment also gives its untouched legs a new entry.
          AND (absent_before OR absent_after OR activity OR factor OR method OR details)
        ORDER BY abs(p.delta) DESC, s.external_id, l.reference
        LIMIT $3`,
      [start.seq, end.seq, limit],
    );
    return {
      fromSeq: start.seq,
      toSeq: end.seq,
      changedLegs: rows[0]?.changed ?? 0,
      ttwDeltaKg: rows[0]?.total ?? "0.000000",
      changes: rows.map(({ changed: _changed, total: _total, ...change }) => change),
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
      LineageLeg & Omit<Lineage, "legs" | "seq" | "id"> & { readonly shipmentId: string }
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
    return {
      id: first.shipmentId,
      externalId: first.externalId,
      seq: pinned.seq,
      customer: first.customer,
      origin: first.origin,
      destination: first.destination,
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
