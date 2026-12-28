/**
 * Writes src/generated from the API's committed contract. A test fails when it is out of date.
 * Only operations that an API key opens become methods: a program can call nothing else.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import openapiTS, { astToString } from "openapi-typescript";
import { format, resolveConfig } from "prettier";

interface Operation {
  readonly operationId: string;
  readonly summary: string;
  readonly security?: readonly Readonly<Record<string, readonly string[]>>[];
  readonly parameters?: readonly { readonly name: string; readonly in: string }[];
  readonly requestBody?: { readonly content: Readonly<Record<string, unknown>> };
}
const contract = new URL("../../../apps/api/openapi.json", import.meta.url);
const NOTE = "/** Generated from apps/api/openapi.json by scripts/generate.ts. Do not edit. */\n";

export async function generate(): Promise<Record<string, string>> {
  const document = JSON.parse(await readFile(contract, "utf8")) as {
    paths: Record<string, Record<string, Operation>>;
  };
  const methods: string[] = [];
  const table: string[] = [];
  for (const [path, item] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      const { operationId: id, summary, security = [], parameters = [], requestBody } = operation;
      const scopes = security.flatMap((way) => way["apiKey"] ?? []);
      if (scopes.length === 0) continue;
      const query = parameters.filter((each) => each.in === "query").map(({ name }) => name);
      const type = requestBody ? Object.keys(requestBody.content)[0] : null;
      methods.push(
        `/** ${summary}. Scope: ${scopes.join(" or ")}. */\n${id}: Method<operations["${id}"]>;`,
      );
      table.push(`${id}: ${JSON.stringify({ method: method.toUpperCase(), path, query, type })},`);
    }
  }
  const options = {
    ...(await resolveConfig(fileURLToPath(import.meta.url))),
    parser: "typescript",
  };
  return {
    "types.ts": NOTE + astToString(await openapiTS(contract)),
    "operations.ts": await format(
      `${NOTE}
import type { Method, Route } from "../client.ts";
import type { operations } from "./types.ts";

export interface Operations {
${methods.join("\n")}
}

export const ROUTES: Readonly<Record<keyof Operations, Route>> = {
${table.join("\n")}
};`,
      options,
    ),
  };
}

if (import.meta.main) {
  for (const [name, text] of Object.entries(await generate())) {
    await writeFile(new URL(`../src/generated/${name}`, import.meta.url), text);
  }
}
