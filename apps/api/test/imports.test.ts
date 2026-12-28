import { runNextJob } from "@plimsoll/db";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.ts";
import { COLUMNS } from "../src/imports/csv.ts";
import { HANDLERS } from "../src/jobs.ts";
import { api, type Client, newClient, pool, read, webhookKey } from "./support.ts";

type Row = Partial<Record<(typeof COLUMNS)[number], string>>;
const row = (over: Row = {}): Row => ({
  shipment_ref: "S-1",
  customer_ref: "C-1",
  customer_name: "Customer One",
  origin: "Hamburg",
  destination: "Vienna",
  leg_ref: "1",
  mode: "road",
  category: "synthetic/lorry",
  mass: "10",
  mass_unit: "tonne",
  mass_quality: "primary",
  distance: "100",
  distance_unit: "km",
  distance_basis: "actual",
  distance_quality: "primary",
  activity_date: "2025-06-15",
  ...over,
});
const csv = (rows: Row[], separator = ","): string =>
  [COLUMNS.join(separator), ...rows.map((r) => COLUMNS.map((c) => r[c] ?? "").join(separator))]
    .map((line) => `${line}\r\n`)
    .join("");

const upload = (
  client: Client,
  body: string | Uint8Array<ArrayBuffer>,
  app = api,
): Promise<Response> =>
  Promise.resolve(
    app.request("/v1/imports?file_name=legs.csv", {
      method: "POST",
      headers: { cookie: client.cookie, "content-type": "text/csv" },
      body,
    }),
  );

interface Outcome {
  id: string;
  status: string;
  [key: string]: unknown;
}
/** Uploads and works the queue until this import is over. */
async function importFile(client: Client, body: string): Promise<Outcome> {
  const response = await upload(client, body);
  expect(response.status).toBe(202);
  const location = response.headers.get("location") ?? "";
  let outcome: Outcome;
  do {
    await runNextJob({ pool, handlers: HANDLERS, log: () => undefined });
    outcome = await read<Outcome>(await client.call("GET", location));
  } while (outcome.status === "queued" || outcome.status === "running");
  return outcome;
}
type Found = { line: number; column: string | null; message: string };
const errorsOf = async (client: Client, id: string): Promise<Found[]> =>
  (await read<{ errors: Found[] }>(await client.call("GET", `/v1/imports/${id}/errors`))).errors;
const total = async (client: Client): Promise<Record<string, unknown>> =>
  (await read<{ total: Record<string, unknown> }>(await client.call("GET", "/v1/emissions"))).total;

describe("an import", () => {
  it("of the same file three times gives one set of legs and one publication", async () => {
    const client = await newClient();
    // The rows of a shipment need not be together.
    const file = csv([row(), row({ shipment_ref: "S-2" }), row({ leg_ref: "2", mass: "5" })]);
    const first = await importFile(client, file);
    expect(first).toMatchObject({ status: "succeeded", rows: 3, saved: 2, rejected: 0, errors: 0 });
    for (let i = 0; i < 2; i += 1) {
      expect(await importFile(client, file)).toMatchObject({ saved: 0, unchanged: 2 });
    }
    expect(await total(client)).toMatchObject({ legs: 3, ttwCo2eKg: "250.000000" });
    expect(await read(await client.call("GET", "/v1/emissions"))).toMatchObject({ seq: 1 });
  });

  it("gives the same result as the API", async () => {
    const [a, b] = await Promise.all([newClient(), newClient()]);
    await importFile(a, csv([row({ mass: "12.345678", distance: "77.7" })]));
    const leg = {
      kind: "transport",
      id: "1",
      mode: "road",
      category: "synthetic/lorry",
      mass: { value: "12.345678", unit: "tonne", quality: "primary" },
      distance: { value: "77.7", unit: "km", basis: "actual", quality: "primary" },
      activityDate: "2025-06-15",
    };
    await b.call("POST", "/v1/shipments", {
      externalId: "S-1",
      customer: { externalId: "C-1", name: "Customer One" },
      origin: "Hamburg",
      destination: "Vienna",
      legs: [leg],
    });
    expect(await total(a)).toEqual(await total(b));
  });

  it("rejects a shipment with one faulty row as a whole, and saves the others", async () => {
    const client = await newClient();
    const outcome = await importFile(
      client,
      csv([row(), row({ leg_ref: "2", mass: "0" }), row({ shipment_ref: "S-2" })]),
    );
    expect(outcome).toMatchObject({ status: "succeeded", saved: 1, rejected: 1, errors: 1 });
    expect(await errorsOf(client, outcome.id)).toMatchObject([
      { line: 3, column: "mass", message: "must be above zero" },
    ]);
    expect((await total(client))["legs"]).toBe(1);
  });

  it("names the line and column of every problem, and what to do", async () => {
    const client = await newClient();
    const rows = [
      row({ shipment_ref: "A", mass: "18,5", distance_unit: "leagues" }),
      row({ shipment_ref: "B" }),
      row({ shipment_ref: "B", leg_ref: "2", origin: "Bremen" }),
      row({ shipment_ref: "C" }),
      row({ shipment_ref: "C" }),
      row({ shipment_ref: "D", mode: "hub", category: "x" }),
      row({ shipment_ref: "", customer_name: "" }),
      row({ shipment_ref: "E", activity_date: "15.06.2025" }),
    ];
    const outcome = await importFile(client, csv(rows, ";"));
    const found = await errorsOf(client, outcome.id);
    const lines = found.map(({ line, column }) => `${line} ${column ?? "row"}`).sort();
    expect(lines).toEqual([
      "2 distance_unit",
      "2 mass",
      "4 origin",
      "6 leg_ref",
      "7 distance",
      "7 distance_basis",
      "7 distance_quality",
      "7 distance_unit",
      "8 customer_name",
      "8 shipment_ref",
      "9 activity_date",
    ]);
    const message = (line: number, column: string): string | undefined =>
      found.find((error) => error.line === line && error.column === column)?.message;
    expect(message(2, "mass")).toBe("use a point for decimals, not a comma");
    expect(message(4, "origin")).toBe("differs from line 3");
    expect(message(6, "leg_ref")).toBe("already used on line 5");
    expect(message(8, "shipment_ref")).toBe("is empty");
    expect(outcome).toMatchObject({ saved: 0, rejected: 6, errors: 11 });
  });

  it("gives its errors in pages", async () => {
    const client = await newClient();
    const rows = Array.from({ length: 5 }, (_, i) => row({ shipment_ref: `S-${i}`, mass: "x" }));
    const { id } = await importFile(client, csv(rows));
    const page = async (after: number): Promise<{ errors: { n: number }[]; next: number | null }> =>
      read(await client.call("GET", `/v1/imports/${id}/errors?limit=3&after=${after}`));
    const first = await page(0);
    const second = await page(first.next ?? 0);
    expect([...first.errors, ...second.errors].map((error) => error.n)).toEqual([1, 2, 3, 4, 5]);
    expect(second.next).toBeNull();
  });

  it("takes quoted cells, a byte order mark, tabs, extra columns and a hub", async () => {
    const client = await newClient();
    const quoted = row({ customer_name: '"Müller, ""Söhne"" & Co"' });
    const plain = csv([quoted, row({ shipment_ref: "S-2", customer_ref: "C-2" })]);
    expect(await importFile(client, `\uFEFF${plain}`)).toMatchObject({ saved: 2, errors: 0 });
    const report = await read<{ groups: { label: string }[] }>(
      await client.call("GET", "/v1/emissions"),
    );
    expect(report.groups.map((group) => group.label).sort()).toEqual([
      "Customer One",
      'Müller, "Söhne" & Co',
    ]);

    const empty = { distance: "", distance_unit: "", distance_basis: "", distance_quality: "" };
    const hub = row({ shipment_ref: "S-3", mode: "hub", category: "x", ...empty });
    const wide = csv([hub], "\t")
      .replace("activity_date", "activity_date\tNotes")
      .replace("2025-06-15", '2025-06-15\t"two\nlines"');
    expect(await importFile(client, wide)).toMatchObject({
      saved: 1,
      refusedLegs: 1,
      ignoredColumns: ["notes"],
    });
  });

  it("reports a row with too few cells", async () => {
    const client = await newClient();
    const { id } = await importFile(client, `${csv([row()])}S-2,C-1\r\n`);
    expect(await errorsOf(client, id)).toMatchObject([
      { line: 3, column: null, message: "the row has 2 cells and the header has 16" },
    ]);
  });
});

describe("a file that cannot be used", () => {
  const latin1 = Uint8Array.from(Buffer.from(csv([row({ origin: "Köln" })]), "latin1"));
  it.each<[string, string | Uint8Array<ArrayBuffer>, RegExp]>([
    ["is empty", "", /no rows|lacks/],
    ["has only a header", csv([]), /no rows/],
    ["lacks columns", "shipment_ref,mass\r\n1,2\r\n", /lacks these columns: customer_ref/],
    [
      "repeats a column",
      csv([row()]).replace("activity_date", "activity_date,mass"),
      /twice: mass/,
    ],
    ["is not UTF-8", latin1, /not UTF-8/],
    ["is binary", "PK\u0003\u0004\0\0", /not UTF-8/],
    ["never closes a quote", csv([row({ origin: '"Hamburg' })]), /not valid CSV/],
  ])("because it %s is refused, and leaves nothing behind", async (_name, body, message) => {
    const client = await newClient();
    const response = await upload(client, body);
    expect(response.status).toBe(400);
    const { error } = await read<{ error: { code: string; message: string } }>(response);
    expect(error.code).toBe("invalid_file");
    expect(error.message).toMatch(message);
    expect((await total(client))["legs"]).toBe(0);
  });

  it("is refused when it is too large, even if it does not say so beforehand", async () => {
    const client = await newClient();
    const small = createApp({ pool, webhookKey, log: () => undefined, maxImportBytes: 1000 });
    const rows = Array.from({ length: 50 }, (_, i) => row({ shipment_ref: `S-${i}` }));
    const response = await upload(client, csv(rows), small);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("larger than");
  });

  it("is refused when it is not sent as CSV, or by an auditor", async () => {
    const [client, auditor] = await Promise.all([newClient(), newClient("auditor")]);
    expect((await client.call("POST", "/v1/imports", {})).status).toBe(415);
    expect((await upload(auditor, csv([row()]))).status).toBe(403);
  });

  it("is marked as failed when the sender disappears", async () => {
    const client = await newClient();
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) controller.error(new Error("connection lost"));
        else controller.enqueue(new TextEncoder().encode(csv([row()])));
        sent = true;
      },
    });
    const response = await api.request("/v1/imports", {
      method: "POST",
      headers: { cookie: client.cookie, "content-type": "text/csv" },
      body,
      duplex: "half",
    });
    expect(response.status).toBe(500);
    expect((await total(client))["legs"]).toBe(0);
  });
});
