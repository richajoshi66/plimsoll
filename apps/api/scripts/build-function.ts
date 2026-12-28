/**
 * Builds the API as one Vercel function, in the layout of the Build Output API:
 * https://vercel.com/docs/build-output-api. Nothing is installed or built on Vercel's side.
 *
 *   pnpm --filter @plimsoll/api build      # writes apps/api/.vercel/output
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { build } from "rolldown";

import { MAX_SECONDS } from "../src/hosted.ts";

const ENTRY = fileURLToPath(new URL("../src/function.ts", import.meta.url));

export async function buildFunction(output: string): Promise<void> {
  const folder = `${output}/functions/index.func`;
  const write = (path: string, content: unknown): Promise<void> =>
    writeFile(path, `${JSON.stringify(content, null, 2)}\n`);
  await rm(output, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  await build({
    input: ENTRY,
    platform: "node",
    // pg's own optional parts, which nothing here uses.
    external: ["pg-native", "pg-cloudflare"],
    logLevel: "warn",
    output: {
      file: `${folder}/index.cjs`,
      format: "cjs",
      exports: "default",
      codeSplitting: false,
    },
  });
  await write(`${folder}/.vc-config.json`, {
    runtime: "nodejs24.x",
    handler: "index.cjs",
    launcherType: "Nodejs",
    maxDuration: MAX_SECONDS,
    supportsResponseStreaming: true,
  });
  await write(`${output}/config.json`, {
    version: 3,
    routes: [{ src: "/(.*)", dest: "/index" }],
    // Any request looks for work, so this only has to arrive. Once a day is what is free.
    crons: [{ path: "/v1/health", schedule: "0 3 * * *" }],
  });
}

if (import.meta.main) {
  await buildFunction(fileURLToPath(new URL("../.vercel/output", import.meta.url)));
}
