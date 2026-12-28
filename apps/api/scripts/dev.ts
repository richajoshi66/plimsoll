/** Starts the local cluster, a database with the demonstration ledger and one account, and the API. */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { createDatabase, createPool, createRoles, loadFactorSets, migrate } from "@plimsoll/db";
import { FACTOR_SETS } from "@plimsoll/factors";

import { startCluster } from "../../../packages/db/scripts/dev-db.ts";
import { seedDemo } from "./demo.ts";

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
if (isNew) {
  const account = {
    email: "admin@example.invalid",
    password: process.env["PLIMSOLL_DEV_PASSWORD"] ?? randomBytes(9).toString("base64url"),
  };
  const app = createPool(await urlFor("plimsoll_app"));
  await seedDemo(owner, app, account);
  await app.end();
  console.log(`Account for this local database, shown once: ${account.email} ${account.password}`);
}
await loadFactorSets(owner, FACTOR_SETS);
await owner.end();

// Kept beside the database, which git ignores: with a new key, the secrets shown earlier would
// not fit any more.
const keyFile = new URL("../../../.data/webhook-key", import.meta.url);
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("base64"));
process.env["PLIMSOLL_WEBHOOK_KEY"] ??= readFileSync(keyFile, "utf8");
process.env["DATABASE_URL"] = await urlFor("plimsoll_app");
await import("../src/server.ts");
