/**
 * Canaries for the architecture rules in eslint.config.js. Each canary is deliberately bad code
 * linted as if it lived at a real path; if a rule stops firing, this test fails. The allowed
 * cases prove a rule is not simply firing on everything.
 *
 * Run with: pnpm check:architecture
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import tseslint from "typescript-eslint";

const eslint = new ESLint({
  cwd: fileURLToPath(new URL("..", import.meta.url)),
  // Canaries are not files on disk, so type information is off; these rules are syntactic.
  overrideConfig: [tseslint.configs.disableTypeChecked],
});

async function messagesFor(path: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path });
  assert.ok(result, "ESLint returned no result");
  const fatal = result.messages.filter((message) => message.fatal === true);
  assert.deepEqual(fatal, [], `the canary does not parse: ${JSON.stringify(fatal)}`);
  return result.messages.map((message) => message.message);
}

const FILE = "packages/engine/src/method/canary.ts";

const canaries: [rule: string, name: string, code: string][] = [
  ["engine-is-pure", "reads the clock", `export const t = () => Date.now();\n`],
  ["engine-is-pure", "builds a date", `export const t = () => new Date();\n`],
  ["engine-is-pure", "calls the network", `export const f = () => fetch("https://x.example");\n`],
  ["engine-is-pure", "reads the environment", `export const e = () => process.env;\n`],
  ["engine-is-pure", "mints an id", `export const id = () => crypto.randomUUID();\n`],
  ["engine-is-pure", "goes round through globalThis", `export const g = globalThis;\n`],
  [
    "engine-is-pure",
    "reads a file",
    `import { readFileSync } from "node:fs";\nexport const r = readFileSync;\n`,
  ],
  [
    "engine-is-pure",
    "takes randomness from node:crypto",
    `import { randomBytes } from "node:crypto";\nexport const r = randomBytes;\n`,
  ],
  [
    "engine-is-pure",
    "imports the database package",
    `import { db } from "@plimsoll/db";\nexport const d = db;\n`,
  ],
  ["engine-is-pure", "imports dynamically", `export const m = () => import("./rational.ts");\n`],
  ["exact-arithmetic", "parses a float", `export const n = (s: string) => parseFloat(s);\n`],
  ["exact-arithmetic", "converts to a number", `export const n = (s: string) => Number(s);\n`],
  ["exact-arithmetic", "converts with a plus sign", `export const n = (s: string) => +s;\n`],
  ["exact-arithmetic", "writes a decimal literal", `export const daf = 1.05;\n`],
  ["exact-arithmetic", "rounds with Math", `export const r = (x: never) => Math.round(x);\n`],
];

const API = "apps/api/src/routes/canary.ts";
const apiCanaries: [name: string, code: string][] = [
  ["imports the driver", `import pg from "pg";\nexport const p = pg;\n`],
  ["runs a query", `export const q = (pool: any) => pool.query("SELECT 1");\n`],
];

const allowed: [name: string, path: string, code: string][] = [
  [
    "the engine hashes",
    FILE,
    `import { createHash } from "node:crypto";\nexport const h = createHash;\n`,
  ],
  ["the engine imports its own files", FILE, `import { x } from "../model.ts";\nexport { x };\n`],
  ["the engine uses BigInt", FILE, `export const n = (s: string) => BigInt(s) * 10n;\n`],
  ["the API reads a query string", API, `export const q = (c: any) => c.req.valid("query");\n`],
  ["a script reads the clock", "scripts/canary.ts", `export const t = () => Date.now();\n`],
];

void describe("architecture rules", () => {
  for (const [rule, name, code] of canaries) {
    void it(`${rule} catches: the engine ${name}`, async () => {
      const messages = await messagesFor(FILE, code);
      assert.ok(
        messages.some((message) => message.includes(rule)),
        `expected ${rule} to fire, got: ${JSON.stringify(messages)}`,
      );
    });
  }
  for (const [name, code] of apiCanaries) {
    void it(`api-has-no-sql catches: the API ${name}`, async () => {
      const messages = await messagesFor(API, code);
      assert.ok(messages.some((message) => message.includes("api-has-no-sql")));
    });
  }
  for (const [name, path, code] of allowed) {
    void it(`allows: ${name}`, async () => {
      const messages = await messagesFor(path, code);
      assert.deepEqual(
        messages.filter((message) =>
          /engine-is-pure|exact-arithmetic|api-has-no-sql/.test(message),
        ),
        [],
      );
    });
  }
});
