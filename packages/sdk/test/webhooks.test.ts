import { describe, expect, it } from "vitest";

import { verifyWebhook, WebhookError } from "../src/index.ts";

/** The example in the Standard Webhooks documentation. In two parts, or scanners take it for real. */
const SECRET = ["whsec", "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"].join("_");
const BODY = '{"test": 2432232314}';
const SIGNATURE = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";
const HEADERS = {
  "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
  "webhook-timestamp": "1614265330",
  "webhook-signature": SIGNATURE,
};
const now = 1614265330;

describe("a webhook message", () => {
  it("is accepted with the right signature, also beside others", async () => {
    expect(await verifyWebhook(SECRET, HEADERS, BODY, { now })).toEqual({ test: 2432232314 });
    const many = new Headers({
      ...HEADERS,
      "webhook-signature": `v1a,x v1,AAAA v1,? ${SIGNATURE}`,
    });
    expect(await verifyWebhook(SECRET, many, BODY, { now: now + 299 })).toBeTruthy();
  });

  it.each<[string, Record<string, string | undefined>, string, number]>([
    ["another body", {}, `${BODY} `, now],
    ["another id", { "webhook-id": "msg_other" }, BODY, now],
    ["another time", { "webhook-timestamp": String(now + 1) }, BODY, now],
    ["an old message", {}, BODY, now + 301],
    ["a message from the future", {}, BODY, now - 301],
    ["no time", { "webhook-timestamp": "soon" }, BODY, now],
    ["no signature", { "webhook-signature": undefined }, BODY, now],
    ["another version", { "webhook-signature": SIGNATURE.replace("v1", "v2") }, BODY, now],
  ])("is refused with %s", async (_name, change, body, at) => {
    await expect(
      verifyWebhook(SECRET, { ...HEADERS, ...change }, body, { now: at }),
    ).rejects.toThrow(WebhookError);
  });

  it("is checked against the present time by itself", async () => {
    await expect(verifyWebhook(SECRET, HEADERS, BODY)).rejects.toThrow("too old");
  });
});
