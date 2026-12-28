/**
 * The whole product for the browser tests: a database of its own with the demonstration ledger,
 * the API as its real process, and the built web app. Prints one line of JSON when it is ready,
 * and removes the database again when its standard input closes.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

import { startCluster } from "../../../packages/db/scripts/dev-db.ts";
import {
  createDatabase,
  createPool,
  createRoles,
  migrate,
} from "../../../packages/db/src/index.ts";
import { seedDemo } from "../../api/scripts/demo.ts";

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));
const name = `plimsoll_e2e_${process.pid}_${Date.now()}`;
const adminUrl = process.env["PLIMSOLL_TEST_ADMIN_URL"] ?? (await startCluster());
const urlFor = (role: string): string => {
  const url = new URL(adminUrl);
  url.username = role;
  url.pathname = `/${name}`;
  return url.href;
};
const children: ChildProcess[] = [];

/** Starts a process and waits until its output shows the port the system gave it. */
function start(
  args: string[],
  cwd: string,
  env: Record<string, string>,
  port: RegExp,
): Promise<string> {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.push(child);
  return new Promise((resolve, reject) => {
    let output = "";
    child.once("exit", (code) => {
      reject(new Error(`${args.join(" ")} ended with ${code}: ${output}`));
    });
    child.stdout.on("data", (data: Buffer) => {
      output = (output + data.toString()).slice(-5000);
      const found = port.exec(output)?.[1];
      if (found) resolve(found);
    });
  });
}

const admin = createPool(adminUrl, 1);
await createRoles(admin);
await createDatabase(admin, name);
const stop = async (): Promise<void> => {
  for (const child of children) child.kill();
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.end();
};

try {
  const account = {
    email: "admin@example.invalid",
    password: randomBytes(12).toString("base64url"),
  };
  const [owner, app] = [
    createPool(urlFor("plimsoll_owner"), 2),
    createPool(urlFor("plimsoll_app")),
  ];
  await migrate(owner);
  await seedDemo(owner, app, account);
  await Promise.all([owner.end(), app.end()]);

  const api = await start(
    ["src/server.ts"],
    path("../../api"),
    {
      DATABASE_URL: urlFor("plimsoll_app"),
      PLIMSOLL_WEBHOOK_KEY: randomBytes(32).toString("base64"),
    },
    /"port":(\d+)/,
  );
  // One session for all tests. Signing in for each of them would run into the limit, as it should.
  const signedIn = await fetch(`http://127.0.0.1:${api}/v1/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(account),
  });
  const session = /=([^;]+)/.exec(signedIn.headers.get("set-cookie") ?? "")?.[1];
  // Straight to the program and not through scripts/next.ts, so that stopping it stops it.
  const web = await start(
    [path("../node_modules/next/dist/bin/next"), "start", "-p", "0", "-H", "localhost"],
    path(".."),
    { PLIMSOLL_API_URL: `http://127.0.0.1:${api}`, NEXT_TELEMETRY_DISABLED: "1" },
    /localhost:(\d+)/,
  );
  console.log(
    JSON.stringify({
      url: `http://localhost:${web}`,
      api: `http://127.0.0.1:${api}`,
      ...account,
      session,
    }),
  );
  process.stdin.resume();
  await new Promise((resolve) => process.stdin.once("close", resolve));
} finally {
  await stop();
}
