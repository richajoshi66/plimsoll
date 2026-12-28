/** Signatures, the addresses that may be reached, and one delivery over a real connection. */
import { createHmac, randomBytes } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

import { runNextJob } from "@plimsoll/db";
import { afterAll, describe, expect, it } from "vitest";

import { webhookHandlers } from "../src/jobs.ts";
import {
  createSender,
  isPublicAddress,
  publicLookup,
  readWebhookKey,
  secretFor,
  signedHeaders,
  urlProblem,
} from "../src/webhooks.ts";
import { newClient, pool, read, webhookKey } from "./support.ts";

describe("a signature", () => {
  it("is the one in the Standard Webhooks documentation", () => {
    const secret = ["whsec", "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"].join("_");
    const headers = signedHeaders(
      secret,
      "msg_p5jXN8AQM9LWM0D4loKWxJek",
      '{"test": 2432232314}',
      1614265330,
    );
    expect(headers["webhook-signature"]).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
  });

  it("uses a secret per endpoint that follows from the key", () => {
    expect(secretFor(webhookKey, "a")).toBe(secretFor(webhookKey, "a"));
    expect(secretFor(webhookKey, "a")).not.toBe(secretFor(webhookKey, "b"));
    expect(secretFor(webhookKey, "a")).not.toBe(secretFor(randomBytes(32), "a"));
    expect(readWebhookKey(webhookKey.toString("base64"))).toEqual(webhookKey);
    for (const text of [undefined, "", "c2hvcnQ="]) {
      expect(() => readWebhookKey(text)).toThrow("32 bytes");
    }
  });
});

describe("only the public internet", () => {
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.31.255.255",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::7f00:1",
    "fc00::1",
    "fe80::1",
    "ff02::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "not an address",
  ])("%s is refused", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111"])("%s is not", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each<[string, string | null]>([
    ["https://example.com/hook", null],
    ["https://8.8.8.8/", null],
    ["http://example.com/", "https"],
    ["nonsense", "https"],
    ["https://user:pass@example.com/", "password"],
    ["https://127.0.0.1/", "public internet"],
    // The same address in other clothes.
    ["https://2130706433/", "public internet"],
    ["https://0x7f.1/", "public internet"],
    ["https://[::1]/", "public internet"],
  ])("%s: %s", (url, problem) => {
    const found = urlProblem(url);
    if (problem === null) expect(found).toBeNull();
    else expect(found).toContain(problem);
  });

  const answer = (found: LookupAddress[] | undefined, all: boolean, error: Error | null = null) =>
    new Promise((resolve) => {
      const resolver = ((_host: string, _options: object, done: (...args: unknown[]) => void) => {
        done(error, found);
      }) as unknown as Parameters<typeof publicLookup>[0];
      publicLookup(resolver)("rebound.example", { all }, (problem, address) => {
        resolve(problem ?? address);
      });
    });
  const good = { address: "8.8.8.8", family: 4 };

  it("counts for the address that is connected to, whatever the name was", async () => {
    expect(await answer([good], true)).toEqual([good]);
    expect(await answer([good], false)).toBe("8.8.8.8");
    // One private address among public ones is enough: the connection may pick any.
    for (const list of [[good, { address: "10.0.0.1", family: 4 }], []]) {
      expect(await answer(list, true)).toBeInstanceOf(Error);
    }
    expect(await answer(undefined, true, new Error("unknown host"))).toMatchObject({
      message: "unknown host",
    });
  });

  it("is what the real sender keeps to", async () => {
    const send = createSender(webhookKey);
    const to = (url: string) => send({ id: "m", webhookId: "w", url, body: "{}" });
    expect(await to("https://localhost:1/")).toMatchObject({
      statusCode: null,
      error: "the address is not on the public internet",
    });
    expect((await to("https://127.0.0.1:1/")).error).toContain("must be on the public internet");
    expect((await to("https://nowhere.invalid/")).error).toContain("could not connect");
  });
});

describe("a delivery", () => {
  let respond: (request: IncomingMessage, body: string) => { status: number; to?: string } | null;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (data: Buffer) => (body += data.toString()));
    request.on("end", () => {
      const answer = respond(request, body);
      if (!answer) return; // keeps the sender waiting
      response.writeHead(answer.status, answer.to ? { location: answer.to } : {}).end("ignored");
    });
  }).listen(0, "127.0.0.1");
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  const here = async (): Promise<string> => {
    if (!server.listening) await once(server, "listening");
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  };

  it("arrives signed, after a failure, and shows up in the log", async () => {
    const admin = await newClient("admin");
    const url = "https://example.com/hook";
    const made = await admin.call("POST", "/v1/webhooks", { url, events: ["import.finished"] });
    const { id, secret } = await read<{ id: string; secret: string }>(made);
    // The API takes public addresses only, so the test sends to this machine instead.
    const target = await here();
    const local = createSender(webhookKey, { allowLocal: true });
    const handlers = webhookHandlers((message) => local({ ...message, url: target }));

    const seen: { headers: IncomingMessage["headers"]; body: string }[] = [];
    respond = ({ headers }, body) => {
      seen.push({ headers, body });
      return { status: seen.length === 1 ? 503 : 204 };
    };
    const sent = await read<{ id: string }>(await admin.call("POST", `/v1/webhooks/${id}/test`));
    const deliveries = async () =>
      (
        await read<{ deliveries: { id: string; status: string; attempts: object[] }[] }>(
          await admin.call("GET", "/v1/webhook-deliveries"),
        )
      ).deliveries;
    const work = async (until: string): Promise<void> => {
      // Other tests in this file's database may have jobs as well.
      for (let i = 0; i < 50; i += 1) {
        await runNextJob({ pool, handlers, log: () => undefined });
        const [delivery] = await deliveries();
        if (delivery?.status === until || (until === "tried" && delivery?.attempts.length)) return;
      }
      throw new Error(`never ${until}`);
    };
    await work("tried");
    expect(await admin.call("POST", `/v1/webhook-deliveries/${sent.id}/replay`)).toMatchObject({
      status: 409,
    });
    const job = webhookHandlers((message) => local({ ...message, url: target }))["webhook"]!;
    expect(await job.step(pool, admin.tenant, sent.id)).toBe("done");

    expect(await deliveries()).toMatchObject([
      {
        id: sent.id,
        status: "delivered",
        attempts: [
          { statusCode: 503, error: "answered 503" },
          { statusCode: 204, error: null },
        ],
      },
    ]);
    expect(seen).toHaveLength(2);
    for (const { headers, body } of seen) {
      expect(headers["webhook-id"]).toBe(sent.id);
      const text = `${sent.id}.${String(headers["webhook-timestamp"])}.${body}`;
      const expected = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(text);
      expect(headers["webhook-signature"]).toBe(`v1,${expected.digest("base64")}`);
      expect(JSON.parse(body)).toMatchObject({ type: "webhook.test", data: {} });
    }
  });

  it("follows no redirect, and does not wait for ever", async () => {
    const url = await here();
    const send = createSender(webhookKey, { allowLocal: true });
    const impatient = createSender(webhookKey, { allowLocal: true, timeoutMs: 200 });
    const message = { id: "m", webhookId: "w", url, body: "{}" };
    let requests = 0;
    respond = () => {
      requests += 1;
      return { status: 302, to: url };
    };
    expect(await send(message)).toMatchObject({ statusCode: 302, error: "answered 302" });
    expect(requests).toBe(1);
    respond = () => null;
    const late = { statusCode: null, error: "no answer in time" };
    expect(await impatient(message)).toMatchObject(late);
  });

  it("can be set up by an administrator only, for a public address, a limited number of times", async () => {
    const analyst = await newClient("analyst");
    const body = { url: "https://example.com/", events: ["import.finished"] };
    expect((await analyst.call("POST", "/v1/webhooks", body)).status).toBe(403);
    const admin = await newClient("admin");
    const inside = { ...body, url: "https://169.254.169.254/latest/meta-data" };
    const refused = await admin.call("POST", "/v1/webhooks", inside);
    expect([refused.status, await refused.text()]).toEqual([
      400,
      expect.stringContaining("must be on the public internet"),
    ]);
    for (let i = 0; i < 10; i += 1) await admin.call("POST", "/v1/webhooks", body);
    expect((await admin.call("POST", "/v1/webhooks", body)).status).toBe(409);
  });

  it("can be asked for again only while its webhook exists", async () => {
    const admin = await newClient("admin");
    const body = { url: "https://example.com/", events: ["import.finished"] };
    const { id } = await read<{ id: string }>(await admin.call("POST", "/v1/webhooks", body));
    const sent = await read<{ id: string }>(await admin.call("POST", `/v1/webhooks/${id}/test`));
    expect((await admin.call("DELETE", `/v1/webhooks/${id}`)).status).toBe(204);
    const again = await admin.call("POST", `/v1/webhook-deliveries/${sent.id}/replay`);
    expect([again.status, await again.text()]).toEqual([409, expect.stringContaining("removed")]);
  });
});
