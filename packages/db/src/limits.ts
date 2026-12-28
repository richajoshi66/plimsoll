/** Rate limits, kept in the database so that all processes of the API share them. */
import type { Pool } from "./client.ts";

export interface Limit {
  /** How many may come at once. */
  readonly burst: number;
  /** Seconds until one more is allowed. */
  readonly everySeconds: number;
}

/** Takes one from the bucket. Returns 0, or the seconds to wait when it is empty. */
export async function takeToken(pool: Pool, bucket: string, limit: Limit): Promise<number> {
  const { rows } = await pool.query<{ wait: number }>(
    "SELECT take_token($1, make_interval(secs => $2), $3) AS wait",
    [bucket, limit.everySeconds, limit.burst],
  );
  return rows[0]?.wait ?? 0;
}
