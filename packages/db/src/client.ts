/** Connections. All tenant data is read and written through `withTenant`. */
import pg from "pg";

export type Pool = pg.Pool;
export type Tx = pg.PoolClient;

/** Dates and times stay text, as exact numbers already do: a JavaScript Date drops microseconds. */
const TEXT_TYPES = new Set<number>([pg.types.builtins.DATE, pg.types.builtins.TIMESTAMPTZ]);

export function createPool(connectionString: string, max = 10): Pool {
  const types = new pg.TypeOverrides();
  for (const oid of TEXT_TYPES) types.setTypeParser(oid, (text: string) => text);
  const pool = new pg.Pool({ connectionString, max, types });
  // An idle connection can be cut by the server. Without a listener that would end the process.
  pool.on("error", () => undefined);
  return pool;
}

export async function transaction<T>(pool: Pool, work: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let broken: Error | undefined;
  try {
    await tx.query("BEGIN");
    const result = await work(tx);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    await tx.query("ROLLBACK").catch((failure: unknown) => {
      broken = failure instanceof Error ? failure : new Error("rollback failed");
    });
    throw error;
  } finally {
    tx.release(broken);
  }
}

/** For statements that return one row by construction. */
export async function one<T extends object>(
  tx: Tx,
  sql: string,
  values: unknown[] = [],
): Promise<T> {
  const { rows } = await tx.query<T>(sql, values);
  if (!rows[0]) throw new Error("expected one row");
  return rows[0];
}

/** Throws unless the database answers. */
export async function ping(pool: Pool): Promise<void> {
  await pool.query("SELECT 1");
}

/** The setting ends with the transaction, so a pooled connection cannot carry it to a stranger. */
export const withTenant = <T>(
  pool: Pool,
  tenantId: string,
  work: (tx: Tx) => Promise<T>,
): Promise<T> =>
  transaction(pool, async (tx) => {
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    return work(tx);
  });

/** Row security is silently skipped for some roles, so refuse to serve requests as one of them. */
export async function assertIsolatedRole(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ role: string; unsafe: boolean }>(`
    SELECT current_user AS role,
           r.rolsuper OR r.rolbypassrls OR EXISTS (
             SELECT 1 FROM pg_class c
              WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
                AND pg_has_role(current_user, c.relowner, 'MEMBER')) AS unsafe
      FROM pg_roles r WHERE r.rolname = current_user`);
  const [row] = rows;
  if (!row || row.unsafe) {
    throw new Error(`role ${row?.role ?? "?"} can step around row-level security`);
  }
}
