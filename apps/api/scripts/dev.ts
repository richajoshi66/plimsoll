/** Starts the local cluster, a database with the published factors and one account, and the API. */
import { randomBytes } from "node:crypto";

import {
  createDatabase,
  createPool,
  createRoles,
  createTenant,
  createUser,
  loadFactorSets,
  migrate,
} from "@plimsoll/db";
import { FACTOR_SETS } from "@plimsoll/factors";

import { startCluster } from "../../../packages/db/scripts/dev-db.ts";

const NAME = "plimsoll_dev";
const admin = createPool(await startCluster(), 1);
await createRoles(admin);
const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [NAME]);
const isNew = rowCount === 0;
if (isNew) await createDatabase(admin, NAME);
await admin.end();

const urlFor = async (role: string): Promise<string> => {
  const url = new URL(await startCluster());
  url.username = role;
  url.pathname = `/${NAME}`;
  return url.href;
};
const owner = createPool(await urlFor("plimsoll_owner"), 1);
await migrate(owner);
await loadFactorSets(owner, FACTOR_SETS);
if (isNew) {
  const tenantId = await createTenant(owner, "Demo Forwarding", "uk-ghg");
  const account = {
    email: "analyst@example.invalid",
    password: randomBytes(9).toString("base64url"),
  };
  await createUser(owner, { ...account, tenantId, role: "analyst" });
  console.log(`Account for this local database, shown once: ${account.email} ${account.password}`);
}
await owner.end();

process.env["DATABASE_URL"] = await urlFor("plimsoll_app");
await import("../src/server.ts");
