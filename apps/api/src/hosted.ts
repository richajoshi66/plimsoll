/** The API as a function on Vercel: the same app, with the work of the queue after each answer. */
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { getRequestListener } from "@hono/node-server";
import { assertIsolatedRole, createPool } from "@plimsoll/db";
import { attachDatabasePool, waitUntil } from "@vercel/functions";

import { createApp } from "./app.ts";
import { HANDLERS, webhookHandlers } from "./jobs.ts";
import { createWaker } from "./wake.ts";
import { createSender, readWebhookKey } from "./webhooks.ts";

/** Vercel ends a function on the free plan after 300 seconds. A step takes up to about 25. */
export const MAX_SECONDS = 300;
const WORK_MS = 240_000;
/** Vercel refuses a request over 4.5 MB before it reaches us. This is the last whole number. */
const MAX_IMPORT = 4 * 1024 * 1024;

type Listener = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

export function createHosted(env: NodeJS.ProcessEnv): Listener {
  const url = env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  const webhookKey = readWebhookKey(env["PLIMSOLL_WEBHOOK_KEY"]);
  // Vercel runs many copies of a function, and each has a pool. Neon's pooler is in front.
  const pool = createPool(url, 5);
  attachDatabasePool(pool); // closes idle connections before the copy is put to sleep

  const log = (event: Record<string, unknown>): void => {
    console.log(JSON.stringify({ time: new Date().toISOString(), ...event }));
  };
  const app = createApp({ pool, log, webhookKey, maxImportBytes: MAX_IMPORT });
  const webhooks = webhookHandlers(createSender(webhookKey));
  const wake = createWaker({ pool, log, workers: [HANDLERS, webhooks], budgetMs: WORK_MS });

  // Serves nobody until the role is known to be a safe one. A failed check is not remembered: the
  // database may only have been asleep.
  let checked: Promise<void> | undefined;
  const isolated = (): Promise<void> =>
    (checked ??= assertIsolatedRole(pool).catch((error: unknown) => {
      checked = undefined;
      throw error;
    }));

  return getRequestListener(
    async (request) => {
      await isolated();
      const response = await app.fetch(request);
      waitUntil(wake());
      return response;
    },
    {
      errorHandler: (error) => {
        log({ level: "error", message: "not able to serve", error: String(error) });
        const message = "the service is not available now";
        const problem = { code: "unavailable", message, requestId: randomUUID() };
        return Response.json({ error: problem }, { status: 503, headers: { "retry-after": "5" } });
      },
    },
  );
}
