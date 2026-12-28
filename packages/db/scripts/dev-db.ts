/**
 * A throwaway PostgreSQL cluster for development and tests, with no Docker.
 *
 *   pnpm --filter @plimsoll/db dev-db start   # creates .data/pg on first use, prints the URL
 *   pnpm --filter @plimsoll/db dev-db stop
 *
 * It runs the PostgreSQL 18 binaries already installed, as the current user, on a free port
 * chosen by the operating system, trusting connections from this machine only. It never touches
 * an installed PostgreSQL service.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const DATA = fileURLToPath(new URL("../../../.data/pg", import.meta.url));
const LOG = fileURLToPath(new URL("../../../.data/pg.log", import.meta.url));
const WINDOWS_BIN = "C:/Program Files/PostgreSQL/18/bin";
const bin = (name: string): string =>
  existsSync(`${WINDOWS_BIN}/${name}.exe`) ? `${WINDOWS_BIN}/${name}.exe` : name;

const isRunning = (): boolean =>
  spawnSync(bin("pg_ctl"), ["status", "-D", DATA], { stdio: "ignore" }).status === 0;

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("no free port"));
      });
    });
  });

/** Starts the cluster if needed and returns the administrator's URL. */
export async function startCluster(): Promise<string> {
  if (!existsSync(`${DATA}/PG_VERSION`)) {
    mkdirSync(fileURLToPath(new URL("../../../.data", import.meta.url)), { recursive: true });
    const options = ["--auth=trust", "--encoding=UTF8", "--no-locale", "--no-instructions"];
    execFileSync(bin("initdb"), ["-D", DATA, "-U", "postgres", ...options], { stdio: "ignore" });
  }
  if (!isRunning()) {
    const settings = {
      port: String(await freePort()),
      listen_addresses: "127.0.0.1",
      min_wal_size: "32MB",
      max_wal_size: "128MB",
    };
    const options = Object.entries(settings).map(([name, value]) => `-c ${name}=${value}`);
    // No inherited output: the server would hold the caller's pipe open for ever.
    execFileSync(bin("pg_ctl"), ["start", "-w", "-D", DATA, "-l", LOG, "-o", options.join(" ")], {
      stdio: "ignore",
    });
  }
  // The fourth line of the pid file is the port.
  const port = readFileSync(`${DATA}/postmaster.pid`, "utf8").split("\n")[3]?.trim() ?? "";
  return `postgres://postgres@127.0.0.1:${port}/postgres`;
}

export function stopCluster(): void {
  if (isRunning()) {
    execFileSync(bin("pg_ctl"), ["stop", "-D", DATA, "-m", "fast"], { stdio: "ignore" });
  }
}

if (import.meta.main) {
  if (process.argv[2] === "start") console.log(await startCluster());
  else if (process.argv[2] === "stop") stopCluster();
  else throw new Error("usage: dev-db start | stop");
}
