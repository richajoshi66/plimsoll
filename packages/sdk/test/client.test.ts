import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { generate } from "../scripts/generate.ts";
import { createClient, pages, PlimsollError } from "../src/index.ts";

/** Answers in turn. A function answers for itself, an Error is thrown. */
function client(answers: (Response | Error)[], retries?: number) {
  const seen: { url: string; init: RequestInit }[] = [];
  const answer = (url: unknown, init: RequestInit = {}): Promise<Response> => {
    seen.push({ url: (url as URL).href, init });
    const next = answers.shift();
    if (!next) throw new Error("one request too many");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  const options = { baseUrl: "https://ledger.example", apiKey: "key", fetch: answer };
  return { seen, api: createClient({ ...options, ...(retries !== undefined && { retries }) }) };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });
const refused = (status: number, headers?: Record<string, string>): Response =>
  json({ error: { code: "some_code", message: "No.", requestId: "r-1" } }, status, headers);
const now = { "retry-after": "0.01" };

describe("the generated files", () => {
  it("match the contract (pnpm generate)", async () => {
    for (const [name, text] of Object.entries(await generate())) {
      const committed = await readFile(
        new URL(`../src/generated/${name}`, import.meta.url),
        "utf8",
      );
      expect(committed.replaceAll("\r\n", "\n"), name).toBe(text);
    }
  });
});

describe("a call", () => {
  it("puts each value where the contract wants it", async () => {
    const { api, seen } = client([json({}), json({})]);
    await api.getLineage({ id: "a/b", seq: 3, as_of: undefined } as never);
    expect(seen[0]?.url).toBe("https://ledger.example/v1/shipments/a%2Fb/lineage?seq=3");
    expect(seen[0]?.init).toMatchObject({
      method: "GET",
      headers: { authorization: "Bearer key" },
    });
    await api.startCalcRun({ body: { from: "2026-01-01", to: "2026-02-01" } });
    expect(seen[1]?.init).toMatchObject({
      method: "POST",
      body: '{"from":"2026-01-01","to":"2026-02-01"}',
      headers: { "content-type": "application/json" },
    });
  });

  it("throws what the API said", async () => {
    const error = await client([refused(404)])
      .api.getEmissions()
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(PlimsollError);
    expect(error).toMatchObject({
      status: 404,
      code: "some_code",
      message: "No.",
      requestId: "r-1",
    });
    const page = new Response("<h1>Bad gateway</h1>", { status: 502 });
    await expect(client([page], 0).api.getEmissions()).rejects.toMatchObject({
      code: "unknown",
      message: "the API answered 502",
      requestId: null,
      issues: [],
    });
  });

  it("waits as long as the limit says, and then repeats even a write", async () => {
    const { api, seen } = client([refused(429, now), refused(429, now), json({ id: "1" })]);
    const body = { from: "2026-01-01", to: "2026-02-01" };
    expect(await api.startCalcRun({ body })).toEqual({ id: "1" });
    expect(seen).toHaveLength(3);
  });

  it("repeats reading after a passing fault, but not writing, and not for ever", async () => {
    const offline = new TypeError("fetch failed");
    const reading = client([offline, json({ ok: 1 })]);
    expect(await reading.api.getEmissions()).toEqual({ ok: 1 });
    const body = { from: "2026-01-01", to: "2026-02-01" };
    for (const fault of [offline, refused(503)]) {
      const writing = client([fault, json({})]);
      await expect(writing.api.startCalcRun({ body })).rejects.toThrow();
      expect(writing.seen).toHaveLength(1);
    }
    const limited = client([refused(429, now), refused(429, now), json({})], 1);
    await expect(limited.api.getEmissions()).rejects.toMatchObject({ status: 429 });
  });

  it("does not repeat a stream, which can be read only once", async () => {
    const { api, seen } = client([refused(429, now), json({})]);
    const body = new Blob(["a,b"]).stream();
    await expect(api.importFile({ body })).rejects.toMatchObject({ status: 429 });
    expect(seen[0]?.init.headers).toMatchObject({ "content-type": "text/csv" });
  });

  it("stops waiting when it is told to", async () => {
    const stop = new AbortController();
    const { api } = client([refused(429, { "retry-after": "30" })]);
    const call = api.getEmissions({}, { signal: stop.signal });
    setTimeout(() => {
      stop.abort(new Error("enough"));
    }, 20);
    await expect(call).rejects.toThrow("enough");
    const late = client([refused(429, { "retry-after": "30" })]);
    await expect(late.api.getEmissions({}, { signal: stop.signal })).rejects.toThrow("enough");
  });
});

describe("pages", () => {
  it("follow the cursor to the end", async () => {
    const { api, seen } = client([
      json({ publications: [3, 2], next: 2 }),
      json({ publications: [1], next: null }),
    ]);
    const all: unknown[] = [];
    for await (const page of pages(api.listPublications, { limit: 2 }, "before")) {
      all.push(...page.publications);
    }
    expect(all).toEqual([3, 2, 1]);
    expect(seen.map(({ url }) => new URL(url).search)).toEqual(["?limit=2", "?before=2&limit=2"]);
  });
});
