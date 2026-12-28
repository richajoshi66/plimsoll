import { spawn } from "node:child_process";
import { once } from "node:events";

/** Starts scripts/stack.ts and passes its address and account on to the tests. */
export default async function setup(): Promise<() => Promise<void>> {
  const stack = spawn(process.execPath, ["scripts/stack.ts"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  process.env["E2E_STACK"] = await new Promise<string>((resolve, reject) => {
    stack.once("exit", (code) => {
      reject(new Error(`the stack ended with ${code}`));
    });
    stack.stdout.once("data", (data: Buffer) => {
      resolve(data.toString());
    });
  });
  return async () => {
    const ended = once(stack, "exit");
    stack.stdin.end();
    await ended;
  };
}
