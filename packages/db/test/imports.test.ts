/** The import job, with a small batch size and a reader that takes one leg per row. */
import { describe, expect, it } from "vitest";

import {
  createImport,
  emissions,
  failImport,
  finishUpload,
  type Import,
  importJob,
  readImport,
  readImportErrors,
  type RowReader,
  saveShipment,
  stageRows,
  withTenant,
} from "../src/index.ts";
import { leg, newTenant, pools, shipment } from "./support/db.ts";

const { app, owner } = pools();

const reader: RowReader = (rows) => {
  const bad = rows.filter(({ cells }) => cells["tonnes"] === "bad");
  if (bad.length > 0) return bad.map(({ line }) => ({ line, column: "tonnes", message: "bad" }));
  return shipment({
    externalId: rows[0]!.cells["shipment_ref"]!,
    legs: rows.map(({ line, cells }) => leg(`${line}`, cells["tonnes"]!)),
  });
};
const job = importJob(reader, 2);

/** One shipment per entry, of so many tonnes. */
async function staged(tenant: string, tonnes: string[]): Promise<string> {
  const id = await createImport(app, tenant, "test.csv");
  const rows = tonnes.map((value, i) => ({
    line: i + 2,
    cells: { shipment_ref: `S-${i}`, tonnes: value },
  }));
  await stageRows(app, tenant, id, rows);
  const file = { bytes: 1, sha256: "x", rows: rows.length, ignoredColumns: [] };
  await finishUpload(app, tenant, id, file);
  return id;
}
async function finish(tenant: string, id: string): Promise<Import> {
  while ((await job.step(app, tenant, id)) === "more");
  return (await readImport(app, tenant, id))!;
}
const stagedRows = async (tenant: string): Promise<number | null> =>
  (await withTenant(app, tenant, (tx) => tx.query("SELECT 1 FROM import_rows"))).rowCount;

describe("the import job", () => {
  it("continues after an interruption without repeating a shipment or an error", async () => {
    const { tenant } = await newTenant(owner);
    const id = await staged(tenant, ["1", "bad", "3", "bad", "5"]);
    expect(await job.step(app, tenant, id)).toBe("more");
    expect(await readImport(app, tenant, id)).toMatchObject({ status: "running", saved: 1 });
    // A step that fails half way takes its progress back with it.
    const broken = importJob((rows) => {
      if (rows[0]?.cells["shipment_ref"] === "S-3") throw new Error("crash");
      return reader(rows);
    }, 2);
    await expect(broken.step(app, tenant, id)).rejects.toThrow("crash");
    expect(await finish(tenant, id)).toMatchObject({
      status: "succeeded",
      saved: 3,
      rejected: 2,
      errors: 2,
    });
    const errors = await readImportErrors(app, tenant, id, 0, 10);
    expect(errors.map(({ n, line }) => [n, line])).toEqual([
      [1, 3],
      [2, 5],
    ]);
    expect((await emissions(app, tenant)).total).toMatchObject({ legs: 3, ttwCo2eKg: "90.000000" });
    expect(await stagedRows(tenant)).toBe(0);
    expect(await job.step(app, tenant, id)).toBe("done"); // once more: no effect
  });

  it("two imports of the same shipments at once agree on one set of legs", async () => {
    const { tenant } = await newTenant(owner);
    const tonnes = Array.from({ length: 10 }, (_, i) => `${i + 1}`);
    const ids = await Promise.all([staged(tenant, tonnes), staged(tenant, tonnes)]);
    const both = await Promise.all(ids.map((id) => finish(tenant, id)));
    expect(both.map((one) => one.saved + one.unchanged)).toEqual([10, 10]);
    expect(both[0]!.saved + both[1]!.saved).toBe(10);
    expect((await emissions(app, tenant)).total.ttwCo2eKg).toBe("550.000000");
  });

  it("corrects shipments that exist, and says how many", async () => {
    const { tenant } = await newTenant(owner);
    await saveShipment(app, tenant, shipment({ externalId: "S-0", legs: [leg("2", "1")] }));
    await saveShipment(app, tenant, shipment({ externalId: "S-1", legs: [leg("old", "1")] }));
    const outcome = await finish(tenant, await staged(tenant, ["1", "2", "3"]));
    expect(outcome).toMatchObject({ saved: 2, unchanged: 1 });
    // The old leg of S-1 is not in the file any more.
    expect((await emissions(app, tenant)).total).toMatchObject({ legs: 3, ttwCo2eKg: "60.000000" });
  });

  it("keeps what was saved when it is given up, and removes the rest", async () => {
    const { tenant } = await newTenant(owner);
    const id = await staged(tenant, ["1", "2", "3"]);
    await job.step(app, tenant, id);
    await job.giveUp(app, tenant, id);
    expect(await readImport(app, tenant, id)).toMatchObject({ status: "failed", saved: 2 });
    expect(await stagedRows(tenant)).toBe(0);
    expect(await job.step(app, tenant, id)).toBe("done");
  });

  it("does not call a finished import failed", async () => {
    const { tenant } = await newTenant(owner);
    const id = await staged(tenant, ["1"]);
    await finish(tenant, id);
    await failImport(app, tenant, id, "too late");
    expect(await readImport(app, tenant, id)).toMatchObject({ status: "succeeded", error: null });
  });
});
