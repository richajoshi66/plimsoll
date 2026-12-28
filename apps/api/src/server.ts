/** The API as a process. DATABASE_URL must name the application's role, never the owner. */
import { serve } from "@hono/node-server";
import { assertIsolatedRole, createPool } from "@plimsoll/db";

import { createApp } from "./app.ts";

const url = process.env["DATABASE_URL"];
if (!url) throw new Error("DATABASE_URL is not set");
const pool = createPool(url);
await assertIsolatedRole(pool);

const log = (event: Record<string, unknown>): void => {
  console.log(JSON.stringify({ time: new Date().toISOString(), ...event }));
};
// Without PORT the operating system picks a free one.
const server = serve(
  {
    fetch: createApp({ pool, log }).fetch,
    port: Number(process.env["PORT"] ?? 0),
    hostname: process.env["HOST"] ?? "127.0.0.1",
  },
  ({ port }) => {
    log({ level: "info", message: "listening", port });
  },
);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => void pool.end());
  });
}
