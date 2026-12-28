/** The API as a process. DATABASE_URL must name the application's role, never the owner. */
import { serve } from "@hono/node-server";
import { assertIsolatedRole, createPool, runWorker } from "@plimsoll/db";

import { createApp } from "./app.ts";
import { HANDLERS, webhookHandlers } from "./jobs.ts";
import { createSender, readWebhookKey } from "./webhooks.ts";

const url = process.env["DATABASE_URL"];
if (!url) throw new Error("DATABASE_URL is not set");
const webhookKey = readWebhookKey(process.env["PLIMSOLL_WEBHOOK_KEY"]);
const pool = createPool(url);
await assertIsolatedRole(pool);

const log = (event: Record<string, unknown>): void => {
  console.log(JSON.stringify({ time: new Date().toISOString(), ...event }));
};
// Enough beside one API. More processes can share the queue.
const stopping = new AbortController();
const webhooks = webhookHandlers(createSender(webhookKey));
const workers = Promise.all(
  [HANDLERS, webhooks, webhooks, webhooks].map((handlers) =>
    runWorker({ pool, handlers, log }, stopping.signal),
  ),
);

// Without PORT the operating system picks a free one.
const server = serve(
  {
    fetch: createApp({ pool, log, webhookKey }).fetch,
    port: Number(process.env["PORT"] ?? 0),
    hostname: process.env["HOST"] ?? "127.0.0.1",
  },
  ({ port }) => {
    log({ level: "info", message: "listening", port });
  },
);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    stopping.abort();
    server.close(() => void workers.then(() => pool.end()));
  });
}
