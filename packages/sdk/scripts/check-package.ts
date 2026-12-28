/**
 * Packs the client as npm would, unpacks it far from this repository, and uses it as a program
 * would: plain JavaScript, no workspace, no dependencies.
 */
import { execFileSync, execSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const folder = await mkdtemp(join(tmpdir(), "plimsoll-sdk-"));
const server = createServer((request, response) => {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ asked: request.url, key: request.headers.authorization }));
}).listen(0, "127.0.0.1");
try {
  await once(server, "listening");
  execSync(`pnpm pack --pack-destination "${folder}"`, { cwd: root, stdio: "ignore" });
  const [archive = ""] = await readdir(folder);
  // A relative name: tar reads the colon in C: as a remote machine.
  execFileSync("tar", ["-xzf", archive], { cwd: folder });
  const program = join(folder, "program.mjs");
  await writeFile(
    program,
    `import { createClient } from "./package/dist/index.js";
     const client = createClient({ baseUrl: process.argv[2], apiKey: "k" });
     console.log(JSON.stringify(await client.getEmissions({ group_by: "lane" })));`,
  );
  const { port } = server.address() as AddressInfo;
  const child = spawn(process.execPath, [program, `http://127.0.0.1:${port}`], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let output = "";
  child.stdout.on("data", (data: Buffer) => (output += data.toString()));
  await once(child, "close");
  const expected = JSON.stringify({ asked: "/v1/emissions?group_by=lane", key: "Bearer k" });
  if (output.trim() !== expected) throw new Error(`the packed client answered: ${output}`);
  console.log(`${archive} works outside the repository`);
} finally {
  server.close();
  await rm(folder, { recursive: true });
}
