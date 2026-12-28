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
  type Actor,
  calculateAndPublish,
  NOBODY,
  type Published,
  type PublishOptions,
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

export const tenantName = (pool: Pool, tenantId: string): Promise<string> =>
  withTenant(
    pool,
    tenantId,
    async (tx) => (await one<{ name: string }>(tx, "SELECT name FROM tenants")).name,
  );

export const saveShipment = (
  pool: Pool,
  tenantId: string,
  input: ShipmentInput,
  actor: Actor = NOBODY,
): Promise<SavedShipment> =>
  retryOnRace(() =>
    withTenant(pool, tenantId, async (tx) => {
      const { shipments, published } = await saveShipments(tx, tenantId, [input], {
        reason: "shipment",
        actor,
      });
      const [saved] = shipments;
      if (!saved) throw new Error("the shipment was not saved");
      return { id: saved.id, revision: saved.revision, ...published };
    }),
  );

interface SavedBatch {
  /** In the order of the input. */
  readonly shipments: readonly {
    readonly id: string;
    readonly revision: number;
    readonly changed: boolean;
  }[];
  /** All of the batch is one publication. */
  readonly published: Published;
}

/** Saves and calculates many shipments with a fixed number of statements. No reference twice. */
export async function saveShipments(
  tx: Tx,
  tenantId: string,
  inputs: readonly ShipmentInput[],
  { reason, actor }: Pick<PublishOptions, "reason" | "actor">,
): Promise<SavedBatch> {
  const prepared = inputs.map(prepare);

  // Two senders of one shipment take turns; other shipments are not held up. Everyone locks in
  // the same order, so two batches cannot wait for each other.
  await tx.query(
    `SELECT pg_advisory_xact_lock(key) FROM (
       SELECT DISTINCT hashtextextended($1 || '/' || ref, 0) AS key
         FROM unnest($2::text[]) ref ORDER BY key OFFSET 0) k`,
    [tenantId, prepared.map((shipment) => shipment.externalId)],
  );
  const known = await tx.query<{ external_id: string; id: string; revision: number; hash: string }>(
    `SELECT s.external_id, s.id, r.revision, r.content_hash AS hash
       FROM shipments s
       CROSS JOIN LATERAL (SELECT revision, content_hash FROM shipment_revisions
                            WHERE tenant_id = s.tenant_id AND shipment_id = s.id
                            ORDER BY revision DESC LIMIT 1) r
      WHERE s.external_id = ANY ($1)`,
    [prepared.map((shipment) => shipment.externalId)],
  );
  const before = new Map(known.rows.map((row) => [row.external_id, row]));
  await saveCustomers(tx, inputs);

  const changed = prepared
    .filter((shipment) => before.get(shipment.externalId)?.hash !== shipment.contentHash)
    .map((shipment) => ({
      ...shipment,
      revision: (before.get(shipment.externalId)?.revision ?? 0) + 1,
    }));
  const revised = await saveRevisions(tx, changed);
  const shipments = prepared.map(({ externalId }) => {
    const id = revised.get(externalId) ?? before.get(externalId)?.id;
    if (id === undefined) throw new Error("a saved shipment is missing");
    const revision = before.get(externalId)?.revision ?? 0;
    const isChanged = revised.has(externalId);
    return { id, revision: isChanged ? revision + 1 : revision, changed: isChanged };
  });
  const same = prepared
    .filter((shipment) => !revised.has(shipment.externalId))
    .reduce((sum, shipment) => sum + shipment.legs.length, 0);
  if (changed.length === 0) {
    const published = { seq: null, written: 0, unchanged: same, refused: 0, runHash: null };
    return { shipments, published };
  }

  const work = await readWork(tx, [...revised.values()]);
  const family = await tenantFamily(tx);
  const published = await calculateAndPublish(tx, work, {
    family,
    reason,
    ...(actor && { actor }),
  });
  return { shipments, published: { ...published, unchanged: published.unchanged + same } };
}

function prepare(input: ShipmentInput) {
  if (new Set(input.legs.map((leg) => leg.id)).size !== input.legs.length) {
    throw new LedgerError("duplicate_leg", "two legs share a reference");
  }
  const legs = input.legs.map((leg) => {
    // The hash must not depend on this database's ids, so the element keeps the caller's names.
    const element: ChainElement = { ...leg, id: `${input.externalId}#${leg.id}` };
    return { reference: leg.id, element, hash: sha256(element as unknown as Canonical) };
  });
  const { externalId, customer, origin, destination } = input;
  const contentHash = sha256({
    customer: customer.externalId,
    origin,
    destination,
    legs: legs.map((leg) => leg.hash),
  });
  return { externalId, customer: customer.externalId, origin, destination, legs, contentHash };
}

async function saveCustomers(tx: Tx, inputs: readonly ShipmentInput[]): Promise<void> {
  const names = new Map(inputs.map(({ customer }) => [customer.externalId, customer.name]));
  const values = [[...names.keys()], [...names.values()]];
  // Not an upsert: that would lock every customer it meets and hold up others' shipments.
  await tx.query(
    `INSERT INTO customers (tenant_id, external_id, name)
     SELECT app_tenant(), * FROM unnest($1::text[], $2::text[]) ORDER BY 2
     ON CONFLICT DO NOTHING`,
    values,
  );
  await tx.query(
    `UPDATE customers c SET name = v.name FROM unnest($1::text[], $2::text[]) v (ref, name)
      WHERE c.external_id = v.ref AND c.name <> v.name`,
    values,
  );
}

/** Adds the revisions and their legs. Returns the shipments' ids by reference. */
async function saveRevisions(
  tx: Tx,
  shipments: readonly (ReturnType<typeof prepare> & { readonly revision: number })[],
): Promise<Map<string, string>> {
  if (shipments.length === 0) return new Map();
  await tx.query(
    `INSERT INTO shipments (tenant_id, external_id)
     SELECT app_tenant(), unnest($1::text[]) ON CONFLICT DO NOTHING`,
    [shipments.map((shipment) => shipment.externalId)],
  );
  const { rows } = await tx.query<{ ref: string; id: string; shipment_id: string }>(
    `WITH input AS (
       SELECT * FROM jsonb_to_recordset($1::jsonb)
         AS i ("externalId" text, customer text, origin text, destination text, revision integer,
               "contentHash" text)),
     added AS (
       INSERT INTO shipment_revisions
              (tenant_id, shipment_id, revision, customer_id, origin, destination, content_hash)
       SELECT s.tenant_id, s.id, i.revision, c.id, i.origin, i.destination, i."contentHash"
         FROM input i
         JOIN shipments s ON s.external_id = i."externalId"
         JOIN customers c ON c.external_id = i.customer
       RETURNING id, shipment_id)
     SELECT s.external_id AS ref, a.id, a.shipment_id FROM added a JOIN shipments s
         ON s.tenant_id = app_tenant() AND s.id = a.shipment_id`,
    [JSON.stringify(shipments.map(({ legs: _legs, ...shipment }) => shipment))],
  );
  const revisions = new Map(rows.map((row) => [row.ref, row]));
  const legs = JSON.stringify(
    shipments.flatMap((shipment) => {
      const { id, shipment_id } = revisions.get(shipment.externalId) ?? {};
      return shipment.legs.map((leg, i) => ({ ...leg, shipment_id, id, position: i + 1 }));
    }),
  );
  await tx.query(
    `INSERT INTO legs (tenant_id, shipment_id, reference)
     SELECT app_tenant(), shipment_id, reference
       FROM jsonb_to_recordset($1::jsonb) AS i (shipment_id uuid, reference text)
     ON CONFLICT DO NOTHING`,
    [legs],
  );
  await tx.query(
    `INSERT INTO leg_revisions (tenant_id, leg_id, shipment_revision_id, position, mode, category,
                                activity_date, element, element_hash)
     SELECT l.tenant_id, l.id, i.id, i.position, coalesce(element->>'mode', 'hub'),
            element->>'category', (element->>'activityDate')::date, element, hash
       FROM jsonb_to_recordset($1::jsonb)
         AS i (shipment_id uuid, id uuid, reference text, position integer, element jsonb, hash text)
       CROSS JOIN LATERAL (SELECT id, tenant_id FROM legs
                            WHERE tenant_id = app_tenant() AND shipment_id = i.shipment_id
                              AND reference = i.reference OFFSET 0) l`,
    [legs],
  );
  return new Map(rows.map((row) => [row.ref, row.shipment_id]));
}

/*
 * The LATERAL ... OFFSET 0 lookups here and above keep the planner to one index lookup per row. A
 * batch is small and the tables are large, but right after a big import its estimates say
 * otherwise, and it would read whole tables for every batch.
 */

/** Every leg these shipments ever had: one that is not in the newest revision is a removal. */
async function readWork(tx: Tx, shipmentIds: readonly string[]): Promise<Work[]> {
  const { rows } = await tx.query<Work>(
    `SELECT l.id AS "legId", coalesce(r.id, e.leg_revision_id) AS "legRevisionId", r.element,
            CASE WHEN e.id IS NOT NULL THEN
              jsonb_build_object('id', e.id, 'legRevisionId', e.leg_revision_id,
                'status', e.status, 'outcome', coalesce(e.result_hash, e.refusal_message))
            END AS current
       FROM unnest($1::uuid[]) s (id)
       CROSS JOIN LATERAL (SELECT id FROM shipment_revisions
                            WHERE tenant_id = app_tenant() AND shipment_id = s.id
                            ORDER BY revision DESC LIMIT 1) newest
       CROSS JOIN LATERAL (SELECT id, tenant_id FROM legs
                            WHERE tenant_id = app_tenant() AND shipment_id = s.id OFFSET 0) l
       LEFT JOIN LATERAL (SELECT id, element FROM leg_revisions
                           WHERE tenant_id = app_tenant() AND shipment_revision_id = newest.id
                             AND leg_id = l.id OFFSET 0) r ON true
       LEFT JOIN LATERAL (SELECT * FROM ledger_entries
                           WHERE tenant_id = l.tenant_id AND leg_id = l.id
                           ORDER BY seq DESC LIMIT 1) e ON true`,
    [shipmentIds],
  );
  return rows;
}
