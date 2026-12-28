/** Shipments in. The same shipment sent twice changes nothing; a correction adds a revision. */
import {
  type Canonical,
  type ChainElement,
  type HubOperation,
  sha256,
  type TransportLeg,
} from "@plimsoll/engine";

import { one, type Pool, transaction, type Tx, withTenant } from "./client.ts";
import { LedgerError } from "./errors.ts";
import {
  calculateAndPublish,
  type Published,
  retryOnRace,
  tenantFamily,
  type Work,
} from "./ledger.ts";

/** An engine element whose `id` is the caller's own reference, unique within the shipment. */
export type LegInput = TransportLeg | HubOperation;

export interface ShipmentInput {
  readonly externalId: string;
  readonly customer: { readonly externalId: string; readonly name: string };
  readonly origin: string;
  readonly destination: string;
  readonly legs: readonly LegInput[];
}

export interface SavedShipment extends Published {
  readonly id: string;
  readonly revision: number;
}

/** Creates a tenant with an empty ledger. Runs as the owner: the application cannot. */
export const createTenant = (owner: Pool, name: string, factorFamily: string): Promise<string> =>
  transaction(owner, async (tx) => {
    const id = await one<{ id: string }>(
      tx,
      "SELECT set_config('app.tenant_id', uuidv7()::text, true) AS id",
      [],
    );
    await tx.query("INSERT INTO tenants (id, name, factor_family) VALUES ($1, $2, $3)", [
      id.id,
      name,
      factorFamily,
    ]);
    await tx.query("INSERT INTO ledger_heads (tenant_id) VALUES ($1)", [id.id]);
    return id.id;
  });

export const saveShipment = (
  pool: Pool,
  tenantId: string,
  input: ShipmentInput,
  actor: string | null = null,
): Promise<SavedShipment> =>
  retryOnRace(() => withTenant(pool, tenantId, (tx) => save(tx, tenantId, input, actor)));

async function save(
  tx: Tx,
  tenantId: string,
  input: ShipmentInput,
  actor: string | null,
): Promise<SavedShipment> {
  const references = new Set(input.legs.map((leg) => leg.id));
  if (references.size !== input.legs.length)
    throw new LedgerError("duplicate_leg", "two legs share a reference");

  // Two senders of one shipment take turns; other shipments are not held up.
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `${tenantId}/${input.externalId}`,
  ]);
  const customer = await one<{ id: string }>(
    tx,
    `INSERT INTO customers (tenant_id, external_id, name) VALUES (app_tenant(), $1, $2)
     ON CONFLICT (tenant_id, external_id) DO UPDATE SET name = excluded.name RETURNING id`,
    [input.customer.externalId, input.customer.name],
  );
  await tx.query(
    `INSERT INTO shipments (tenant_id, external_id) VALUES (app_tenant(), $1)
     ON CONFLICT DO NOTHING`,
    [input.externalId],
  );
  const shipment = await one<{ id: string; revision: number; content_hash: string | null }>(
    tx,
    `SELECT s.id, coalesce(r.revision, 0) AS revision, r.content_hash
       FROM shipments s
       LEFT JOIN LATERAL (SELECT revision, content_hash FROM shipment_revisions
                           WHERE tenant_id = s.tenant_id AND shipment_id = s.id
                           ORDER BY revision DESC LIMIT 1) r ON true
      WHERE s.external_id = $1`,
    [input.externalId],
  );
  const elements = input.legs.map((leg) => {
    // The hash must not depend on this database's ids, so the element keeps the caller's names.
    const element: ChainElement = { ...leg, id: `${input.externalId}#${leg.id}` };
    return { reference: leg.id, element, hash: sha256(element as unknown as Canonical) };
  });
  const contentHash = sha256({
    customer: input.customer.externalId,
    origin: input.origin,
    destination: input.destination,
    legs: elements.map((leg) => leg.hash),
  });
  if (shipment.content_hash === contentHash) {
    return {
      id: shipment.id,
      revision: shipment.revision,
      seq: null,
      written: 0,
      unchanged: elements.length,
      runHash: null,
    };
  }

  const revision = await one<{ id: string; revision: number }>(
    tx,
    `INSERT INTO shipment_revisions
            (tenant_id, shipment_id, revision, customer_id, origin, destination, content_hash)
     VALUES (app_tenant(), $1, $2, $3, $4, $5, $6) RETURNING id, revision`,
    [shipment.id, shipment.revision + 1, customer.id, input.origin, input.destination, contentHash],
  );
  await tx.query(
    `INSERT INTO legs (tenant_id, shipment_id, reference)
     SELECT app_tenant(), $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,
    [shipment.id, [...references]],
  );
  await tx.query(
    `INSERT INTO leg_revisions (tenant_id, leg_id, shipment_revision_id, position, mode, category,
                                activity_date, element, element_hash)
     SELECT app_tenant(), l.id, $2, i.position,
            coalesce(i.item->'element'->>'mode', 'hub'), i.item->'element'->>'category',
            (i.item->'element'->>'activityDate')::date, i.item->'element', i.item->>'hash'
       FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS i (item, position)
       JOIN legs l ON l.shipment_id = $1 AND l.reference = i.item->>'reference'`,
    [shipment.id, revision.id, JSON.stringify(elements)],
  );

  // Every leg this shipment ever had: a leg missing from the new revision is a removal.
  const work = await tx.query<Work>(
    `SELECT l.id AS "legId", coalesce(r.id, e.leg_revision_id) AS "legRevisionId", r.element,
            CASE WHEN e.id IS NOT NULL THEN
              jsonb_build_object('id', e.id, 'legRevisionId', e.leg_revision_id,
                'status', e.status, 'outcome', coalesce(e.result_hash, e.refusal_message))
            END AS current
       FROM legs l
       LEFT JOIN leg_revisions r ON r.tenant_id = l.tenant_id AND r.leg_id = l.id
                                AND r.shipment_revision_id = $2
       LEFT JOIN ledger_entries e ON e.tenant_id = l.tenant_id AND e.leg_id = l.id
             AND NOT EXISTS (SELECT 1 FROM ledger_entries n
                              WHERE n.tenant_id = e.tenant_id AND n.supersedes_id = e.id)
      WHERE l.shipment_id = $1`,
    [shipment.id, revision.id],
  );
  const family = await tenantFamily(tx);
  const published = await calculateAndPublish(tx, work.rows, { family, reason: "shipment", actor });
  return { id: shipment.id, revision: revision.revision, ...published };
}
