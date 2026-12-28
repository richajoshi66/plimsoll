/** Applies migrations/*.sql in order, each once, as the owning role. */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

import { type Pool, transaction } from "./client.ts";

const DIRECTORY = new URL("../migrations/", import.meta.url);

export async function migrate(owner: Pool, directory: URL = DIRECTORY): Promise<string[]> {
  const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  return transaction(owner, async (tx) => {
    // Two deployments at once: the second waits, then finds nothing to do.
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('plimsoll.migrate'))");
    await tx.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await tx.query<{ name: string; sha256: string }>(
      "SELECT name, sha256 FROM schema_migrations",
    );
    const done = new Map(rows.map((row) => [row.name, row.sha256]));
    const applied: string[] = [];
    for (const name of files) {
      const sql = await readFile(new URL(name, directory), "utf8");
      const hash = createHash("sha256").update(sql).digest("hex");
      const before = done.get(name);
      if (before === hash) continue;
      if (before !== undefined) throw new Error(`migration ${name} changed after it was applied`);
      await tx.query(sql);
      await tx.query("INSERT INTO schema_migrations (name, sha256) VALUES ($1, $2)", [name, hash]);
      applied.push(name);
    }
    return applied;
  });
}
