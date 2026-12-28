/**
 * Prepares a hosted database, in this order:
 *
 *   setup     once, as the host's administrator: two roles, their passwords and the database
 *   migrate   at every deployment, as the owner: the schema and the published factors
 *   seed      once, if wanted: the demonstration ledger and one account, whose password it prints
 *
 * The addresses come from the environment, because arguments are visible to other programs:
 * PLIMSOLL_ADMIN_URL (setup), PLIMSOLL_OWNER_URL (all) and PLIMSOLL_APP_URL (setup, seed). `setup`
 * gives the roles the passwords that stand in the last two.
 */
import { randomBytes } from "node:crypto";

import {
  assertIsolatedRole,
  createPool,
  loadFactorSets,
  migrate,
  type Pool,
  prepareServer,
} from "@plimsoll/db";
import { FACTOR_SETS } from "@plimsoll/factors";

import { seedDemo } from "./demo.ts";

function address(name: string, role?: string): URL {
  const text = process.env[name];
  if (!text) throw new Error(`${name} is not set`);
  // An invalid address is not repeated in the message: it may hold a password.
  if (!URL.canParse(text)) throw new Error(`${name} is not an address`);
  const url = new URL(text);
  if (role !== undefined && url.username !== role) throw new Error(`${name} must be for ${role}`);
  return url;
}
const owner = (): URL => address("PLIMSOLL_OWNER_URL", "plimsoll_owner");
const app = (): URL => address("PLIMSOLL_APP_URL", "plimsoll_app");

async function using<T>(url: URL, work: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = createPool(url.href, 2);
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

const COMMANDS: Readonly<Record<string, () => Promise<void>>> = {
  setup: async () => {
    const [name, ownerUrl, appUrl] = [owner().pathname.slice(1), owner(), app()];
    if (!ownerUrl.password || !appUrl.password) throw new Error("both roles need a password");
    const passwords = {
      owner: decodeURIComponent(ownerUrl.password),
      app: decodeURIComponent(appUrl.password),
    };
    await using(address("PLIMSOLL_ADMIN_URL"), (pool) => prepareServer(pool, name, passwords));
    await using(appUrl, assertIsolatedRole);
    console.log(`database ${name} is ready to migrate`);
  },
  migrate: async () => {
    await using(owner(), async (pool) => {
      const applied = await migrate(pool);
      await loadFactorSets(pool, FACTOR_SETS);
      console.log(applied.length > 0 ? `applied ${applied.join(", ")}` : "nothing to migrate");
    });
  },
  seed: async () => {
    const account = {
      email: "admin@example.invalid",
      password: randomBytes(12).toString("base64url"),
    };
    await using(owner(), (ownerPool) =>
      using(app(), async (appPool) => {
        const { rowCount } = await ownerPool.query("SELECT 1 FROM users LIMIT 1");
        if (rowCount !== 0) throw new Error("the ledger has accounts already");
        await seedDemo(ownerPool, appPool, account);
      }),
    );
    console.log(`Account, shown once: ${account.email} ${account.password}`);
  },
};

const command = COMMANDS[process.argv[2] ?? ""];
if (!command) throw new Error(`usage: database.ts ${Object.keys(COMMANDS).join(" | ")}`);
await command();
