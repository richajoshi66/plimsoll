/** What an administrator does once per server and database, before the owner can migrate. */
import type { Pool } from "./client.ts";

/**
 * Two roles, neither a superuser and neither able to skip row security. The owner migrates and
 * loads factors; the application serves requests and owns nothing. Passwords are set elsewhere.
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
