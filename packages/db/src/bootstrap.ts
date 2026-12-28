/** What an administrator does once per server and database, before the owner can migrate. */
import type { Pool } from "./client.ts";

/**
 * Two roles, neither a superuser and neither able to skip row security. The owner migrates and
 * loads factors; the application serves requests and owns nothing. Locally they need no password.
 */
export async function createRoles(admin: Pool): Promise<void> {
  for (const role of ["plimsoll_owner", "plimsoll_app"]) {
    await admin.query(`
      DO $$ BEGIN
        CREATE ROLE ${role} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
      EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
      END $$`);
  }
}

export async function createDatabase(admin: Pool, name: string): Promise<void> {
  if (!/^[a-z_0-9]+$/.test(name)) throw new RangeError(`not a plain database name: ${name}`);
  await admin.query(`CREATE DATABASE ${name} OWNER plimsoll_owner`);
}

/**
 * The same on a server that somebody else runs, where the administrator is no superuser: Neon, for
 * one. May run again, to change a password. The roles must be made here, with SQL. Those made in
 * Neon's console, API or Terraform provider may skip row security, and tenants would see each
 * other's data.
 */
export async function prepareServer(
  admin: Pool,
  name: string,
  passwords: { readonly owner: string; readonly app: string },
): Promise<void> {
  await createRoles(admin);
  for (const [role, password] of [
    ["plimsoll_owner", passwords.owner],
    ["plimsoll_app", passwords.app],
  ] as const) {
    // ALTER ROLE takes no parameters, so the server quotes the password.
    const { rows } = await admin.query<{ sql: string }>(
      "SELECT format('ALTER ROLE %I PASSWORD %L', $1::text, $2::text) AS sql",
      [role, password],
    );
    for (const { sql } of rows) await admin.query(sql);
  }
  // Only a role that could become the owner may give it a database.
  await admin.query("GRANT plimsoll_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE");
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
  if (rowCount === 0) await createDatabase(admin, name);
}
