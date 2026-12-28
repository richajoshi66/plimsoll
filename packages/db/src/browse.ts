/** Lists to find a way through the ledger: the shipments behind a total, and its publications. */
import { type Pool, withTenant } from "./client.ts";
import { intensityOf, isoUtc, pin, type Totals } from "./reports.ts";

/** Where a page ends: the sort value and the id that breaks ties. */
export interface Cursor {
  readonly ttwCo2eKg: string;
  readonly id: string;
}

export interface ShipmentsQuery {
  readonly seq?: number | "latest";
  /** The same keys as the groups of an emissions report. */
  readonly customer?: string;
  readonly lane?: string;
  readonly mode?: string;
  readonly from?: string;
  readonly to?: string;
  readonly after?: Cursor;
  readonly limit?: number;
}

export interface ShipmentRow extends Totals {
  readonly id: string;
  readonly externalId: string;
  readonly customer: { readonly externalId: string; readonly name: string };
  readonly origin: string;
  readonly destination: string;
  readonly firstDate: string;
}

export interface ShipmentPage {
  readonly seq: number;
  readonly publishedAt: string | null;
  readonly shipments: readonly ShipmentRow[];
  readonly next: Cursor | null;
}

/**
 * Shipments at a publication, largest first. With a filter on mode or date, a shipment shows only
 * the legs that match, so that the rows add up to the group they came from.
 */
export const listShipments = (
  pool: Pool,
  tenantId: string,
  { seq = "latest", customer, lane, mode, from, to, after, limit = 50 }: ShipmentsQuery = {},
): Promise<ShipmentPage> =>
  withTenant(pool, tenantId, async (tx) => {
    const pinned = await pin(tx, seq);
    const { rows } = await tx.query<Omit<ShipmentRow, "intensityG">>(
      `SELECT sh.id, sh.external_id AS "externalId",
              jsonb_build_object('externalId', c.external_id, 'name', c.name) AS customer,
              s.origin, s.destination, min(r.activity_date) AS "firstDate",
              coalesce(sum(e.ttw_kg), 0.000000)::text AS "ttwCo2eKg",
              CASE WHEN count(e.wtt_kg) = count(*)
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
         JOIN shipments sh ON sh.tenant_id = s.tenant_id AND sh.id = s.shipment_id
         JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
        WHERE e.status <> 'removed'
          AND ($2::text IS NULL OR c.external_id = $2)
          AND ($3::text IS NULL OR s.origin || ' > ' || s.destination = $3)
          AND ($4::text IS NULL OR r.mode = $4)
          AND ($5::date IS NULL OR r.activity_date >= $5)
          AND ($6::date IS NULL OR r.activity_date < $6)
        GROUP BY sh.id, sh.external_id, c.external_id, c.name, s.origin, s.destination
       HAVING $7::numeric IS NULL OR (coalesce(sum(e.ttw_kg), 0), sh.id) < ($7, $8::uuid)
        ORDER BY coalesce(sum(e.ttw_kg), 0) DESC, sh.id DESC LIMIT $9`,
      [
        pinned.seq,
        customer ?? null,
        lane ?? null,
        mode ?? null,
        from ?? null,
        to ?? null,
        after?.ttwCo2eKg ?? null,
        after?.id ?? null,
        limit + 1, // one more, to know whether there is a next page
      ],
    );
    const page = rows.slice(0, limit);
    const last = rows.length > limit ? page.at(-1) : undefined;
    return {
      ...pinned,
      shipments: page.map((row) => ({
        ...row,
        intensityG: intensityOf(row.wtwCo2eKg, row.tonneKm),
      })),
      next: last ? { ttwCo2eKg: last.ttwCo2eKg, id: last.id } : null,
    };
  });

export const PUBLICATION_REASONS = ["shipment", "recalculation", "import"] as const;

export interface Publication {
  readonly seq: number;
  readonly publishedAt: string;
  readonly reason: (typeof PUBLICATION_REASONS)[number];
  readonly factorSetIds: readonly string[];
  readonly methodVersion: string;
  readonly runHash: string;
  /** The whole ledger after this publication. */
  readonly total: Pick<Totals, "ttwCo2eKg" | "wtwCo2eKg" | "legs" | "refused">;
}

/** Newest first. `before` is the number of the last publication on the previous page. */
export const listPublications = (
  pool: Pool,
  tenantId: string,
  { before, limit = 100 }: { readonly before?: number; readonly limit?: number } = {},
): Promise<Publication[]> =>
  withTenant(pool, tenantId, async (tx) => {
    // Summary rows are differences, so a running sum is the total after each publication. One
    // dimension covers every entry once.
    const { rows } = await tx.query<Publication>(
      `SELECT p.seq, ${isoUtc("p.published_at")} AS "publishedAt", p.reason,
              p.factor_set_ids AS "factorSetIds", p.method_version AS "methodVersion",
              p.run_hash AS "runHash",
              jsonb_build_object(
                'ttwCo2eKg', t.ttw::numeric(30,6)::text,
                'wtwCo2eKg', CASE WHEN t.legs > 0 AND t.refused = 0 AND t.without_wtt = 0
                                  THEN (t.ttw + t.wtt)::numeric(30,6)::text END,
                'legs', t.legs, 'refused', t.refused) AS total
         FROM (SELECT p.seq, sum(sum(coalesce(d.ttw_kg, 0))) OVER so_far AS ttw,
                      sum(sum(coalesce(d.wtt_kg, 0))) OVER so_far AS wtt,
                      sum(sum(coalesce(d.legs, 0))) OVER so_far AS legs,
                      sum(sum(coalesce(d.refused, 0))) OVER so_far AS refused,
                      sum(sum(coalesce(d.without_wtt, 0))) OVER so_far AS without_wtt
                 FROM publications p
                 LEFT JOIN rollup_deltas d
                   ON d.tenant_id = p.tenant_id AND d.seq = p.seq AND d.dimension = 'mode'
                GROUP BY p.seq WINDOW so_far AS (ORDER BY p.seq)) t
         JOIN publications p ON p.seq = t.seq
        WHERE $1::integer IS NULL OR p.seq < $1
        ORDER BY p.seq DESC LIMIT $2`,
      [before ?? null, limit],
    );
    return rows;
  });
