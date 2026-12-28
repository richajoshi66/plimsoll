/** Checks that a webhook message is from Plimsoll, as https://www.standardwebhooks.com describes. */

export type WebhookEvent = { readonly timestamp: string } & (
  | {
      readonly type: "publication.created";
      readonly data: {
        readonly seq: number;
        readonly reason: "shipment" | "recalculation" | "import";
        /** Entries in this publication. */
        readonly legs: number;
      };
    }
  | {
      readonly type: "import.finished" | "calc_run.finished";
      readonly data: { readonly id: string; readonly status: "succeeded" | "failed" };
    }
  | { readonly type: "webhook.test"; readonly data: Readonly<Record<string, never>> }
);

export class WebhookError extends Error {
  override readonly name = "WebhookError";
}

const bytes = (base64: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));

/**
 * Returns the event, or throws a WebhookError. `body` must be the text as it arrived: parsing it
 * and writing it again can change it. A message can come twice; its `webhook-id` tells.
 */
export async function verifyWebhook(
  secret: string,
  headers: Headers | Readonly<Record<string, string | string[] | undefined>>,
  body: string,
  /** Older messages are refused, so that a message that was listened to cannot be used again. */
  { toleranceSeconds = 300, now = Date.now() / 1000 } = {},
): Promise<WebhookEvent> {
  const read = (name: string): string => {
    const value = headers instanceof Headers ? headers.get(name) : headers[name];
    if (typeof value !== "string") throw new WebhookError(`the header ${name} is missing`);
    return value;
  };
  const id = read("webhook-id");
  const timestamp = read("webhook-timestamp");
  const signatures = read("webhook-signature").split(" ");
  // Not a number is refused as well.
  if (!(Math.abs(now - Number(timestamp)) <= toleranceSeconds)) {
    throw new WebhookError("the message is too old, or the clocks differ");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    bytes(secret.replace(/^whsec_/, "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`);
  for (const signature of signatures) {
    const [version, value = ""] = signature.split(",");
    if (version !== "v1" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) continue;
    // Compares in constant time.
    if (await crypto.subtle.verify("HMAC", key, bytes(value), signed)) {
      return JSON.parse(body) as WebhookEvent;
    }
  }
  throw new WebhookError("the signature does not fit");
}
