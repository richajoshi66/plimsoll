/**
 * Imports: rows are staged as they arrive, then a job turns them into shipments in batches. The
 * batch and its progress are saved together, so an interrupted import continues without repeats.
 */
import { one, type Pool, type Tx, withTenant } from "./client.ts";
import type { JobHandler } from "./jobs.ts";
import { type Actor, NOBODY, retryOnRace } from "./ledger.ts";
import { isoUtc } from "./reports.ts";
import { saveShipments, type ShipmentInput } from "./shipments.ts";
import { emit } from "./webhooks.ts";

export const IMPORT_STATUSES = ["receiving", "queued", "running", "succeeded", "failed"] as const;

export type Cells = Readonly<Record<string, string>>;
export interface StagedRow {
  readonly line: number;
  readonly cells: Cells;
}
export interface RowError {
  readonly line: number;
  /** Null when the problem is the row as a whole. */
  readonly column: string | null;
  readonly message: string;
}
/** Turns the rows of one shipment into a shipment, or says what is wrong with them. */
export type RowReader = (rows: readonly StagedRow[]) => ShipmentInput | readonly RowError[];

export interface Import {
  readonly id: string;
  readonly createdAt: string;
  readonly fileName: string;
  readonly status: (typeof IMPORT_STATUSES)[number];
  readonly sha256: string | null;
  readonly ignoredColumns: readonly string[];
  readonly rows: number;
  readonly saved: number;
  readonly unchanged: number;
  readonly rejected: number;
  readonly refusedLegs: number;
  readonly errors: number;
  readonly error: string | null;
}

export const createImport = (
  pool: Pool,
  tenantId: string,
  fileName: string,
  actor: Actor = NOBODY,
): Promise<string> =>
  withTenant(pool, tenantId, async (tx) => {
    const { id } = await one<{ id: string }>(
      tx,
      `INSERT INTO imports (tenant_id, file_name, requested_by, requested_by_key)
       VALUES (app_tenant(), $1, $2, $3) RETURNING id`,
      [fileName, actor.userId, actor.keyId],
    );
    return id;
  });

/** Each call is a transaction of its own, so no connection waits for a slow sender. */
export const stageRows = (
  pool: Pool,
  tenantId: string,
  id: string,
  rows: readonly StagedRow[],
): Promise<void> =>
  withTenant(pool, tenantId, async (tx) => {
    await tx.query(
      `INSERT INTO import_rows (tenant_id, import_id, shipment_ref, line, cells)
       SELECT app_tenant(), $1, left(coalesce(cells->>'shipment_ref', ''), 201), line, cells
         FROM jsonb_to_recordset($2::jsonb) AS r (line integer, cells jsonb)`,
      [id, JSON.stringify(rows)],
    );
  });

/** The file is complete: hands it to the queue. */
export const finishUpload = (
  pool: Pool,
  tenantId: string,
  id: string,
  file: { bytes: number; sha256: string; rows: number; ignoredColumns: readonly string[] },
): Promise<void> =>
  withTenant(pool, tenantId, async (tx) => {
    await tx.query(
      `UPDATE imports SET status = 'queued', bytes = $2, sha256 = $3, rows = $4,
              ignored_columns = $5 WHERE id = $1 AND status = 'receiving'`,
      [id, file.bytes, file.sha256, file.rows, file.ignoredColumns],
    );
    await tx.query("SELECT enqueue_job('import', $1)", [id]);
  });

/** Ends an import early. What earlier batches saved stays saved, and the counts say how much. */
export const failImport = (
  pool: Pool,
  tenantId: string,
  id: string,
  reason: string,
): Promise<void> =>
  withTenant(pool, tenantId, async (tx) => {
    await tx.query("DELETE FROM import_rows WHERE import_id = $1", [id]);
    const { rowCount } = await tx.query(
      `UPDATE imports SET status = 'failed', error = $2, finished_at = now()
        WHERE id = $1 AND status NOT IN ('succeeded', 'failed')`,
      [id, reason],
    );
    if (rowCount) await emit(tx, "import.finished", { id, status: "failed" });
  });

const COLUMNS = `id, ${isoUtc("created_at")} AS "createdAt", file_name AS "fileName", status, sha256,
  ignored_columns AS "ignoredColumns", rows, saved, unchanged, rejected,
  refused_legs AS "refusedLegs", errors, error`;

/** Newest first. `before` is the id of the last import on the previous page. */
export const listImports = (
  pool: Pool,
  tenantId: string,
  { before, limit }: { readonly before?: string | undefined; readonly limit: number },
): Promise<Import[]> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rows } = await tx.query<Import>(
      `SELECT ${COLUMNS} FROM imports WHERE $1::uuid IS NULL OR id < $1 ORDER BY id DESC LIMIT $2`,
      [before ?? null, limit],
    );
    return rows;
  });

export const readImport = (pool: Pool, tenantId: string, id: string): Promise<Import | null> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rows } = await tx.query<Import>(`SELECT ${COLUMNS} FROM imports WHERE id = $1`, [id]);
    return rows[0] ?? null;
  });

/** Errors after number `after`, in the order they were found. */
export const readImportErrors = (
  pool: Pool,
  tenantId: string,
  id: string,
  after: number,
  limit: number,
): Promise<(RowError & { readonly n: number })[]> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rows } = await tx.query<RowError & { n: number }>(
      `SELECT n, line, column_name AS "column", message FROM import_errors
        WHERE import_id = $1 AND n > $2 ORDER BY n LIMIT $3`,
      [id, after, limit],
    );
    return rows;
  });

/** `batch` is the number of shipments per transaction and per publication. */
export const importJob = (read: RowReader, batch = 1000): JobHandler => ({
  step: async (pool, tenantId, id) => {
    const state = await retryOnRace(() =>
      withTenant(pool, tenantId, (tx) => importBatch(tx, tenantId, id, read, batch)),
    );
    // On its own, after the commit: it takes seconds, and the ledger's lock is free again.
    if (state === "done") await pool.query("SELECT refresh_statistics()");
    return state;
  },
  giveUp: (pool, tenantId, id) =>
    failImport(pool, tenantId, id, "the import failed repeatedly and was stopped"),
});

async function importBatch(
  tx: Tx,
  tenantId: string,
  id: string,
  read: RowReader,
  batch: number,
): Promise<"more" | "done"> {
  // The row lock keeps out a second worker that got the job after a lease ran out.
  const state = await one<{
    status: string;
    last_ref: string | null;
    errors: number;
    requested_by: string | null;
    requested_by_key: string | null;
  }>(
    tx,
    `SELECT status, last_ref, errors, requested_by, requested_by_key
       FROM imports WHERE id = $1 FOR UPDATE`,
    [id],
  );
  if (state.status === "succeeded" || state.status === "failed") return "done";

  const { rows: groups } = await tx.query<{ ref: string; rows: StagedRow[] }>(
    `SELECT shipment_ref AS ref,
            jsonb_agg(jsonb_build_object('line', line, 'cells', cells) ORDER BY line) AS rows
       FROM import_rows
      WHERE tenant_id = app_tenant() AND import_id = $1
        AND ($2::text IS NULL OR shipment_ref > $2)
      GROUP BY shipment_ref ORDER BY shipment_ref LIMIT $3`,
    [id, state.last_ref, batch],
  );
  const shipments: ShipmentInput[] = [];
  const errors: RowError[] = [];
  for (const group of groups) {
    const outcome = read(group.rows);
    if ("externalId" in outcome) shipments.push(outcome);
    else errors.push(...outcome);
  }
  const saved =
    shipments.length > 0
      ? await saveShipments(tx, tenantId, shipments, {
          reason: "import",
          actor: { userId: state.requested_by, keyId: state.requested_by_key },
        })
      : null;
  await tx.query(
    `INSERT INTO import_errors (tenant_id, import_id, n, line, column_name, message)
     SELECT app_tenant(), $1, $2 + n, line, "column", message
       FROM ROWS FROM (jsonb_to_recordset($3::jsonb)
              AS (line integer, "column" text, message text)) WITH ORDINALITY
         AS e (line, "column", message, n)`,
    [id, state.errors, JSON.stringify(errors)],
  );
  const done = groups.length < batch;
  if (done) await tx.query("DELETE FROM import_rows WHERE import_id = $1", [id]);
  const changed = saved?.shipments.filter((shipment) => shipment.changed).length ?? 0;
  await tx.query(
    `UPDATE imports SET status = CASE WHEN $2 THEN 'succeeded' ELSE 'running' END,
            finished_at = CASE WHEN $2 THEN now() END, last_ref = coalesce($3, last_ref),
            saved = saved + $4, unchanged = unchanged + $5, rejected = rejected + $6,
            refused_legs = refused_legs + $7, errors = errors + $8
      WHERE id = $1`,
    [
      id,
      done,
      groups.at(-1)?.ref ?? null,
      changed,
      shipments.length - changed,
      groups.length - shipments.length,
      saved?.published.refused ?? 0,
      errors.length,
    ],
  );
  if (!done) return "more";
  await emit(tx, "import.finished", { id, status: "succeeded" });
  return "done";
}
