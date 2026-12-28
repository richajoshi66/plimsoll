/** The whole product for development: the database, the API and the web app. Ctrl+C stops both. */
import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));
const children: ChildProcess[] = [];
const stop = (): void => {
  for (const child of children) child.kill();
};

const api = spawn(process.execPath, ["scripts/dev.ts"], {
  cwd: path("../apps/api"),
  stdio: ["ignore", "pipe", "inherit"],
});
children.push(api);
api.on("exit", stop);

let output = "";
let isWebStarted = false;
api.stdout.on("data", (data: Buffer) => {
  process.stdout.write(data);
  if (isWebStarted) return;
  output += data.toString();
  const port = /"message":"listening","port":(\d+)/.exec(output)?.[1];
  if (!port) return;
  isWebStarted = true;
  const web = spawn(
    process.execPath,
    [path("../apps/web/node_modules/next/dist/bin/next"), "dev", "-p", "0", "-H", "localhost"],
    {
      cwd: path("../apps/web"),
      stdio: "inherit",
      env: {
        ...process.env,
        PLIMSOLL_API_URL: `http://127.0.0.1:${port}`,
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  );
  children.push(web);
  web.on("exit", stop);
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, stop);
