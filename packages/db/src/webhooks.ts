/** Events for other systems: written with the change they report, delivered by a job. */
import pg from "pg";

import { one, type Pool, type Tx, withTenant } from "./client.ts";
import type { JobHandler } from "./jobs.ts";
import { isoUtc } from "./reports.ts";

export const EVENTS = ["publication.created", "import.finished", "calc_run.finished"] as const;
export type EventType = (typeof EVENTS)[number];
/** Sent on request only, so nobody subscribes to it. */
export const TEST_EVENT = "webhook.test";

export const DELIVERY_STATUSES = ["pending", "delivered", "failed"] as const;
/** Each event is written once per endpoint, within the transaction that publishes. */
export const MAX_ENDPOINTS = 10;

export interface Webhook {
  readonly id: string;
  readonly url: string;
  readonly events: readonly EventType[];
  readonly createdAt: string;
}

export interface Attempt {
  /** Null when there was no answer. */
  readonly statusCode: number | null;
  /** Null when it was delivered. */
  readonly error: string | null;
  readonly ms: number;
}

export interface Delivery {
  readonly id: string;
  readonly webhookId: string;
  readonly type: string;
  readonly status: (typeof DELIVERY_STATUSES)[number];
  readonly createdAt: string;
  readonly nextAttemptAt: string | null;
  readonly attempts: readonly (Attempt & { readonly n: number; readonly at: string })[];
}

const bodyOf = (type: string, data: object): string =>
  JSON.stringify({ type, timestamp: new Date().toISOString(), data });

/** Call it in the transaction of the change. Identifiers and counts only: the rest is behind the API. */
export async function emit(tx: Tx, type: EventType, data: object): Promise<void> {
  await tx.query(
    `WITH added AS (
       INSERT INTO webhook_deliveries (tenant_id, endpoint_id, type, body)
       SELECT tenant_id, id, $1, $2 FROM webhook_endpoints
        WHERE removed_at IS NULL AND $1 = ANY (events) RETURNING id)
     SELECT enqueue_job('webhook', id) FROM added`,
    [type, bodyOf(type, data)],
  );
}

/** Null when the tenant has as many endpoints as it may have. */
export const createWebhook = (
  pool: Pool,
  tenantId: string,
  { url, events }: Pick<Webhook, "url" | "events">,
  createdBy: string | null,
): Promise<string | null> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO webhook_endpoints (tenant_id, url, events, created_by)
       SELECT app_tenant(), $1, $2, $3
        WHERE (SELECT count(*) FROM webhook_endpoints WHERE removed_at IS NULL) < $4
       RETURNING id`,
      [url, [...new Set(events)], createdBy, MAX_ENDPOINTS],
    );
    return rows[0]?.id ?? null;
  });

export const listWebhooks = (pool: Pool, tenantId: string): Promise<Webhook[]> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rows } = await tx.query<Webhook>(
      `SELECT id, url, events, ${isoUtc("created_at")} AS "createdAt"
         FROM webhook_endpoints WHERE removed_at IS NULL ORDER BY id DESC`,
    );
    return rows;
  });

/** Its log stays. What is still waiting is not sent any more. */
export const removeWebhook = (pool: Pool, tenantId: string, id: string): Promise<boolean> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rowCount } = await tx.query(
      "UPDATE webhook_endpoints SET removed_at = now() WHERE id = $1 AND removed_at IS NULL",
      [id],
    );
    return rowCount === 1;
  });

/** Returns the delivery, or null when there is no such endpoint. */
export const testWebhook = (pool: Pool, tenantId: string, id: string): Promise<string | null> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO webhook_deliveries (tenant_id, endpoint_id, type, body)
       SELECT tenant_id, id, $2, $3 FROM webhook_endpoints WHERE id = $1 AND removed_at IS NULL
       RETURNING id`,
      [id, TEST_EVENT, bodyOf(TEST_EVENT, {})],
    );
    const [delivery] = rows;
    if (!delivery) return null;
    await tx.query("SELECT enqueue_job('webhook', $1)", [delivery.id]);
    return delivery.id;
  });

/** Newest first. `before` is the id of the last delivery on the previous page. */
export const listDeliveries = (
  pool: Pool,
  tenantId: string,
  { before, limit }: { readonly before?: string | undefined; readonly limit: number },
): Promise<Delivery[]> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rows } = await tx.query<Delivery>(
      `SELECT d.id, d.endpoint_id AS "webhookId", d.type, d.status,
              ${isoUtc("d.created_at")} AS "createdAt",
              ${isoUtc("d.next_attempt_at")} AS "nextAttemptAt",
              coalesce((SELECT jsonb_agg(jsonb_build_object('n', a.n, 'at', ${isoUtc("a.at")},
                          'ms', a.ms, 'statusCode', a.status_code, 'error', a.error) ORDER BY a.n)
                          FROM webhook_attempts a WHERE a.delivery_id = d.id), '[]') AS attempts
         FROM webhook_deliveries d
        WHERE $1::uuid IS NULL OR d.id < $1 ORDER BY d.id DESC LIMIT $2`,
      [before ?? null, limit],
    );
    return rows;
  });

/** The same message again, under the same id. */
export async function replayDelivery(
  pool: Pool,
  tenantId: string,
  id: string,
): Promise<"replayed" | "pending" | "removed" | "unknown"> {
  try {
    return await withTenant(pool, tenantId, async (tx) => {
      const { rows } = await tx.query<{ status: string; removed: boolean }>(
        `SELECT d.status, e.removed_at IS NOT NULL AS removed FROM webhook_deliveries d
           JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE d.id = $1 FOR UPDATE OF d`,
        [id],
      );
      const [found] = rows;
      if (!found) return "unknown";
      if (found.removed) return "removed";
      if (found.status === "pending") return "pending";
      await tx.query(
        `UPDATE webhook_deliveries SET status = 'pending', tries = 0, next_attempt_at = now()
          WHERE id = $1`,
        [id],
      );
      await tx.query("SELECT enqueue_job('webhook', $1)", [id]);
      return "replayed";
    });
  } catch (error) {
    // The worker has saved the outcome and is about to remove the job.
    if (error instanceof pg.DatabaseError && error.code === "23505") return "pending";
    throw error;
  }
}

export type Send = (message: {
  readonly id: string;
  readonly webhookId: string;
  readonly url: string;
  readonly body: string;
}) => Promise<Attempt>;

/** Seconds to wait after each failure: seven attempts within about 31 hours. */
export const RETRIES = [5, 60, 600, 3600, 6 * 3600, 20 * 3600] as const;

/**
 * No transaction is open while the receiver is being waited for. A worker that dies after
 * sending and before saving sends the message again: delivery is at least once, and the receiver
 * recognises a repeat by the id.
 */
export const webhookJob = (send: Send, retries: readonly number[] = RETRIES): JobHandler => ({
  step: async (pool, tenantId, id) => {
    const message = await withTenant(pool, tenantId, (tx) =>
      one<{ webhookId: string; url: string; body: string; status: string; removed: boolean }>(
        tx,
        `SELECT d.endpoint_id AS "webhookId", e.url, d.body, d.status,
                e.removed_at IS NOT NULL AS removed
           FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id
          WHERE d.id = $1`,
        [id],
      ),
    );
    if (message.status !== "pending") return "done";
    if (message.removed) {
      await giveUp(pool, tenantId, id);
      return "done";
    }
    const { webhookId, url, body } = message;
    const attempt = await send({ id, webhookId, url, body });
    return withTenant(pool, tenantId, async (tx) => {
      const { n, tries } = await one<{ n: number; tries: number }>(
        tx,
        `UPDATE webhook_deliveries SET attempts = attempts + 1, tries = tries + 1
          WHERE id = $1 RETURNING attempts AS n, tries`,
        [id],
      );
      await tx.query(
        `INSERT INTO webhook_attempts (tenant_id, delivery_id, n, ms, status_code, error)
         VALUES (app_tenant(), $1, $2, $3, $4, $5)`,
        [id, n, attempt.ms, attempt.statusCode, attempt.error],
      );
      const wait = attempt.error === null ? undefined : retries[tries - 1];
      const status =
        attempt.error === null ? "delivered" : wait === undefined ? "failed" : "pending";
      await tx.query(
        `UPDATE webhook_deliveries
            SET status = $2, next_attempt_at = now() + make_interval(secs => $3) WHERE id = $1`,
        [id, status, wait ?? null],
      );
      return wait === undefined ? "done" : { againInSeconds: wait };
    });
  },
  giveUp,
});

async function giveUp(pool: Pool, tenantId: string, id: string): Promise<void> {
  await withTenant(pool, tenantId, (tx) =>
    tx.query(
      `UPDATE webhook_deliveries SET status = 'failed', next_attempt_at = NULL
        WHERE id = $1 AND status = 'pending'`,
      [id],
    ),
  );
}
