/** Writes openapi.json. A test fails when the committed copy is out of date. */
import { writeFileSync } from "node:fs";

import { createPool } from "@plimsoll/db";

import { createApp, document } from "../src/app.ts";

// Describing the routes needs no database; the pool never connects.
const api = createApp({
  pool: createPool("postgres://unused"),
  log: () => undefined,
  webhookKey: Buffer.alloc(32),
});
const path = new URL("../openapi.json", import.meta.url);
writeFileSync(path, `${JSON.stringify(document(api), null, 2)}\n`);
