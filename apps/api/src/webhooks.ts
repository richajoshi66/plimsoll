/**
 * Signing and sending. The addresses come from customers, so a request must not reach anything
 * that is not on the public internet: not this machine, not the network around it, and not a
 * cloud provider's metadata service.
 */
import { createHmac } from "node:crypto";
import { lookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

import type { Attempt, Send } from "@plimsoll/db";

const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  NOT_PUBLIC.addSubnet(net, bits);
}
for (const [net, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  NOT_PUBLIC.addSubnet(net, bits, "ipv6");
}
/** All public IPv6 addresses so far come from here. IPv4 written as IPv6 does not. */
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !NOT_PUBLIC.check(address);
  return version === 6 && PUBLIC_V6.check(address, "ipv6") && !NOT_PUBLIC.check(address, "ipv6");
}

/** What is wrong with an address that a customer typed, or null. */
export function urlProblem(text: string): string | null {
  const url = URL.parse(text);
  if (url?.protocol !== "https:") return "must be an https address";
  if (url.username || url.password) return "must not contain a password";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0 && !isPublicAddress(host)) return "must be on the public internet";
  return null;
}

class NotPublic extends Error {}

/**
 * Checks the addresses that the connection is about to use. Looking the name up beforehand would
 * not do: its owner could give another answer the second time.
 */
export const publicLookup =
  (resolve: typeof lookup = lookup): LookupFunction =>
  (host, options, done) => {
    resolve(host, { ...options, all: true }, (error, found) => {
      if (error) {
        done(error, ""); // there is no list at all then, whatever the types say
        return;
      }
      const first = found.at(0);
      if (!first || !found.every(({ address }) => isPublicAddress(address))) {
        done(new NotPublic(), "");
      } else if (options.all) done(null, found);
      else done(null, first.address, first.family);
    });
  };

/**
 * The secret of an endpoint, derived from one key that only this process knows. The database
 * holds no secret, so a copy of it does not let anyone forge a message.
 */
export const secretFor = (key: Buffer, webhookId: string): string =>
  `whsec_${createHmac("sha256", key).update(`webhook/${webhookId}`).digest("base64")}`;

/** As https://www.standardwebhooks.com describes, so that receivers can use an existing library. */
export function signedHeaders(
  secret: string,
  id: string,
  body: string,
  seconds: number,
): Record<string, string> {
  const signature = createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64"))
    .update(`${id}.${seconds}.${body}`)
    .digest("base64");
  return {
    "webhook-id": id,
    "webhook-timestamp": String(seconds),
    "webhook-signature": `v1,${signature}`,
  };
}

/** Said to the customer, so without details of our network. */
function reasonOf(error: unknown): string {
  if (error instanceof NotPublic) return "the address is not on the public internet";
  if (error instanceof Error && error.name === "AbortError") return "no answer in time";
  const code = error instanceof Error && "code" in error ? String(error.code) : "unknown";
  return `could not connect (${code})`;
}

export interface SenderOptions {
  readonly timeoutMs?: number;
  /** For tests only: receivers on this machine, without TLS. */
  readonly allowLocal?: boolean;
}

export const createSender =
  (key: Buffer, { timeoutMs = 10_000, allowLocal = false }: SenderOptions = {}): Send =>
  ({ id, webhookId, url, body }) =>
    new Promise<Attempt>((resolve) => {
      const start = performance.now();
      const finish = (statusCode: number | null, error: string | null): void => {
        resolve({ statusCode, error, ms: Math.round(performance.now() - start) });
      };
      // Checked again, although creating the endpoint did: the rules may be stricter by now.
      const problem = allowLocal ? null : urlProblem(url);
      if (problem) {
        finish(null, `the address ${problem}`);
        return;
      }
      const seconds = Math.floor(Date.now() / 1000);
      const request = (allowLocal ? httpRequest : httpsRequest)(url, {
        method: "POST",
        agent: false,
        signal: AbortSignal.timeout(timeoutMs),
        ...(!allowLocal && { lookup: publicLookup() }),
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          "user-agent": "Plimsoll-Webhooks",
          ...signedHeaders(secretFor(key, webhookId), id, body, seconds),
        },
      });
      request.on("response", (response) => {
        const status = response.statusCode ?? 0;
        // The status is all that counts. The content is not read, and a redirect is not followed:
        // it could lead to an address that was never checked.
        finish(status, status >= 200 && status < 300 ? null : `answered ${status}`);
        response.destroy();
      });
      request.on("error", (error) => {
        finish(null, reasonOf(error));
      });
      request.end(body);
    });

/** PLIMSOLL_WEBHOOK_KEY: 32 random bytes in base64. Changing it changes every endpoint's secret. */
export function readWebhookKey(text: string | undefined): Buffer {
  const key = Buffer.from(text ?? "", "base64");
  if (key.length !== 32) throw new Error("PLIMSOLL_WEBHOOK_KEY must be 32 bytes in base64");
  return key;
}
