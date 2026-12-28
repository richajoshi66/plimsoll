import { readdir } from "node:fs/promises";

import { FACTOR_SETS } from "@plimsoll/factors";
import { describe, expect, it } from "vitest";

import {
  changes,
  createRoles,
  createTenant,
  currentFactorSets,
  emissions,
  factorSets,
  lineage,
  loadFactorSets,
  migrate,
  readFactors,
  saveShipment,
  transaction,
} from "../src/index.ts";
import {
  recalculate,
  correctFactors,
  leg,
  newTenant,
  pools,
  shipment,
  syntheticSet,
  withFreshDatabase,
} from "./support/db.ts";

const { admin, app, owner } = pools();
const YEAR = { from: "2025-01-01", to: "2026-01-01" };

describe("factor sets", () => {
  it("come back from the database exactly as published", async () => {
    await loadFactorSets(owner, FACTOR_SETS);
    await loadFactorSets(owner, FACTOR_SETS); // again: no effect
    const read = await transaction(app, (tx) =>
      readFactors(
        tx,
        FACTOR_SETS.map((set) => set.id),
      ),
    );
    const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : 1);
    expect(read.sort(byId)).toEqual(FACTOR_SETS.flatMap((set) => set.factors).sort(byId));
    expect(await transaction(app, (tx) => currentFactorSets(tx, "uk-ghg"))).toEqual([
      "uk-ghg-2025",
      "uk-ghg-2026",
    ]);
  });

  it("cannot be changed under the same id", async () => {
    const { family } = await newTenant(owner);
    await expect(loadFactorSets(owner, [syntheticSet(`${family}-2025`, "0.11")])).rejects.toThrow(
      "differs from the one recorded",
    );
  });

  it("cannot hold two factors for the same day", async () => {
    const set = syntheticSet("synthetic-overlap-2025", "0.1");
    const [first] = set.factors;
    const twice = { ...set, factors: [first!, { ...first!, id: "another" }] };
    await expect(loadFactorSets(owner, [twice])).rejects.toThrow("exclusion constraint");
  });
});

describe("migrations", () => {
  it("build a database from nothing, also when two deployments start together", async () => {
    await createRoles(admin); // again: no effect
    await withFreshDatabase(admin, async (fresh) => {
      const runs = await Promise.all([migrate(fresh), migrate(fresh)]);
      const files = await readdir(new URL("../migrations/", import.meta.url));
      expect(files.length).toBeGreaterThan(6);
      expect(runs.flat()).toEqual(files.sort());
    });
  });

  it("run once", async () => {
    expect(await migrate(owner)).toEqual([]);
  });

  it("refuse a file that changed after it was applied", async () => {
    await expect(
      migrate(owner, new URL("./support/changed-migrations/", import.meta.url)),
    ).rejects.toThrow("changed after it was applied");
  });
});

describe("shipments", () => {
  it("are calculated and published when they arrive", async () => {
    const { tenant } = await newTenant(owner);
    const saved = await saveShipment(app, tenant, shipment());
    expect(saved).toMatchObject({ revision: 1, seq: 1, written: 1, unchanged: 0 });
    const report = await emissions(app, tenant);
    // 10 t x 100 km = 1,000 tonne-km, at 0.1 and 0.02 kg.
    expect(report.total).toEqual({
      ttwCo2eKg: "100.000000",
      wtwCo2eKg: "120.000000",
      tonneKm: "1000.0000",
      intensityG: "120.00",
      legs: 1,
      refused: 0,
      withoutFuelProduction: 0,
    });
  });

  it("sent twice, even at the same moment, count once", async () => {
    const { tenant } = await newTenant(owner);
    const saves = await Promise.all(
      Array.from({ length: 5 }, () => saveShipment(app, tenant, shipment())),
    );
    expect(saves.map((save) => save.seq).filter((seq) => seq !== null)).toEqual([1]);
    expect((await emissions(app, tenant)).total.legs).toBe(1);
  });

  it("keep the customer and lane of a past report when they are corrected", async () => {
    const { tenant } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    const customer = { externalId: "C-2", name: "Customer Two" };
    await saveShipment(app, tenant, shipment({ customer, destination: "Graz" }));
    const then = await emissions(app, tenant, { seq: 1, groupBy: "lane" });
    const now = await emissions(app, tenant, { groupBy: "lane" });
    expect(then.groups.map((group) => group.key)).toEqual(["Hamburg > Vienna"]);
    expect(now.groups.map((group) => group.key)).toEqual(["Hamburg > Graz"]);
    expect((await emissions(app, tenant, { seq: 1 })).groups[0]?.key).toBe("C-1");
    const [change] = (await changes(app, tenant, 1, 2)).changes;
    expect(change).toMatchObject({
      causes: ["shipment_details_changed"],
      ttwDeltaKg: "0.000000",
    });
  });

  it("with two legs of one reference are refused", async () => {
    const { tenant } = await newTenant(owner);
    const legs = [leg("1", "10"), leg("1", "20")];
    await expect(saveShipment(app, tenant, shipment({ legs }))).rejects.toThrow(
      "share a reference",
    );
  });

  it("record a refusal as an entry, and then give no total", async () => {
    const { tenant } = await newTenant(owner);
    const legs = [leg("1", "10"), leg("2", "10", { category: "synthetic/unknown" })];
    const saved = await saveShipment(app, tenant, shipment({ legs }));
    const { total } = await emissions(app, tenant);
    expect(total).toMatchObject({ legs: 2, refused: 1, ttwCo2eKg: "100.000000", wtwCo2eKg: null });
    const trail = await lineage(app, tenant, saved.id);
    expect(trail?.legs[1]).toMatchObject({ status: "refused", refusal: { code: "no_factor" } });
  });
});

describe("legs that give no full total", () => {
  it("a hub operation without a factor is refused", async () => {
    const { tenant } = await newTenant(owner);
    const hub = {
      kind: "hub" as const,
      id: "h",
      category: "synthetic/warehouse",
      mass: { value: "10", unit: "tonne" as const, quality: "primary" as const },
      activityDate: "2025-06-15",
    };
    await saveShipment(app, tenant, shipment({ legs: [hub] }));
    const report = await emissions(app, tenant, { groupBy: "mode" });
    expect(report.groups).toMatchObject([{ key: "hub", refused: 1, wtwCo2eKg: null }]);
  });

  it("a US factor covers fuel burnt only, and the report counts it", async () => {
    await loadFactorSets(owner, FACTOR_SETS);
    const tenant = await createTenant(owner, "US lanes", "us-epa");
    const legs = [leg("1", "10", { category: "medium-and-heavy-duty-truck" })];
    await saveShipment(app, tenant, shipment({ legs }));
    const { total } = await emissions(app, tenant);
    expect(total).toMatchObject({ withoutFuelProduction: 1, refused: 0, wtwCo2eKg: null });
    expect(total.ttwCo2eKg).not.toBe("0.000000");
  });
});

describe("recalculation", () => {
  it("of an unchanged year writes nothing and gives the same run hash", async () => {
    const { tenant } = await newTenant(owner);
    for (let i = 1; i <= 5; i += 1) {
      await saveShipment(app, tenant, shipment({ externalId: `S-${i}`, legs: [leg("1", `${i}`)] }));
    }
    const first = await recalculate(app, tenant, YEAR);
    const second = await recalculate(app, tenant, YEAR);
    expect(first).toMatchObject({ status: "succeeded", seq: null, written: 0, calculated: 5 });
    expect(first.runHash).toMatch(/^[0-9a-f]{64}$/);
    expect(second.runHash).toBe(first.runHash);
  });

  it("gives another tenant with the same shipments the same run hash", async () => {
    const { family, tenant } = await newTenant(owner);
    const twin = await createTenant(owner, "Twin", family);
    const [a, b] = await Promise.all([tenant, twin].map((id) => saveShipment(app, id, shipment())));
    expect(a?.runHash).toBe(b?.runHash);
  });

  it("with a corrected edition explains the difference, and touches only its period", async () => {
    const { tenant, family } = await newTenant(owner);
    const legs = [leg("in", "10"), leg("out", "10", { activityDate: "2025-03-01" })];
    const { id } = await saveShipment(app, tenant, shipment({ legs }));
    await correctFactors(owner, family, "0.12");
    const run = await recalculate(app, tenant, { from: "2025-06-01", to: "2025-07-01" });
    expect(run).toMatchObject({ seq: 2, written: 1, calculated: 1 });

    const report = await changes(app, tenant, 1, "latest");
    expect(report).toMatchObject({ changedLegs: 1, ttwDeltaKg: "20.000000" });
    expect(report.changes[0]).toMatchObject({
      leg: "in",
      causes: ["factor_changed"],
      before: { ttwCo2eKg: "100.000000", ttwFactorId: `${family}-2025/ttw` },
      after: { ttwCo2eKg: "120.000000", ttwFactorId: `${family}-2025-r2/ttw` },
    });
    const then = await lineage(app, tenant, id, 1);
    // 2 x (100 + 20) kg, and 20 kg more for the one leg in the period.
    expect(then?.wtwCo2eKg).toBe("240.000000");
    expect((await lineage(app, tenant, id))?.wtwCo2eKg).toBe("260.000000");
    expect(then?.legs[0]?.ttw?.factor).toMatchObject({ value: "0.1", validFrom: "2025-01-01" });
    expect(then?.legs[0]?.ttw?.factor.set).toMatchObject({ publisher: "SYNTHETIC" });
  });
});

describe("a shipment's own total", () => {
  it.each(["synthetic/unknown", "synthetic/burnt-only"])(
    "is missing when one leg has none: %s",
    async (category) => {
      const { tenant } = await newTenant(owner);
      const legs = [leg("1", "10"), leg("2", "10", { category })];
      const { id } = await saveShipment(app, tenant, shipment({ legs }));
      const found = await lineage(app, tenant, id);
      expect(found?.legs[0]?.wtwCo2eKg).toBe("120.000000");
      expect(found?.wtwCo2eKg).toBeNull();
    },
  );
});

describe("changes", () => {
  it("name corrected, added and removed legs, and leave untouched ones out", async () => {
    const { tenant } = await newTenant(owner);
    const same = leg("same", "7");
    await saveShipment(app, tenant, shipment({ legs: [same, leg("a", "10"), leg("b", "20")] }));
    await saveShipment(app, tenant, shipment({ legs: [same, leg("a", "15"), leg("c", "1")] }));
    const report = await changes(app, tenant, 1, 2);
    const { changes: list, changedLegs, ttwDeltaKg, summary } = report;
    expect(list.map(({ leg: name, causes, ttwDeltaKg: kg }) => [name, causes, kg])).toEqual([
      ["b", ["removed"], "-200.000000"],
      ["a", ["activity_corrected"], "50.000000"],
      ["c", ["added"], "10.000000"],
    ]);
    expect([changedLegs, ttwDeltaKg]).toEqual([3, "-140.000000"]);
    expect(summary).toEqual([
      { causes: ["removed"], legs: 1, ttwDeltaKg: "-200.000000" },
      { causes: ["activity_corrected"], legs: 1, ttwDeltaKg: "50.000000" },
      { causes: ["added"], legs: 1, ttwDeltaKg: "10.000000" },
    ]);
    // The totals agree with the explanation, even when the list is cut short.
    const [before, after] = await Promise.all([1, 2].map((seq) => emissions(app, tenant, { seq })));
    expect([before?.total.ttwCo2eKg, after?.total.ttwCo2eKg]).toEqual(["370.000000", "230.000000"]);
    expect(await changes(app, tenant, 1, 2, 1)).toMatchObject({
      changedLegs: 3,
      ttwDeltaKg,
      summary,
    });
  });

  it("are empty between a report and itself", async () => {
    const { tenant } = await newTenant(owner);
    await saveShipment(app, tenant, shipment());
    expect(await changes(app, tenant, 1, 1)).toMatchObject({
      changedLegs: 0,
      summary: [],
      changes: [],
    });
  });

  it("follow a leg that is removed and comes back", async () => {
    const { tenant } = await newTenant(owner);
    const both = [leg("1", "10"), leg("2", "10")];
    await saveShipment(app, tenant, shipment({ legs: both }));
    await saveShipment(app, tenant, shipment({ legs: both.slice(0, 1) }));
    await saveShipment(app, tenant, shipment({ legs: both }));
    const totals = await Promise.all([1, 2, 3].map((seq) => emissions(app, tenant, { seq })));
    expect(totals.map((report) => report.total.legs)).toEqual([2, 1, 2]);
    expect(await changes(app, tenant, 1, 3)).toMatchObject({ changedLegs: 0 });
  });
});

describe("reports", () => {
  it("list the factor sets, and which are still in use", async () => {
    const { family } = await newTenant(owner);
    await correctFactors(owner, family, "0.2");
    const sets = (await factorSets(app)).filter((set) => set.family === family);
    expect(sets.map(({ id, current, factors }) => [id, current, factors])).toEqual([
      [`${family}-2025`, false, 3],
      [`${family}-2025-r2`, true, 3],
    ]);
  });

  it("of an empty ledger are zero, with no total claimed", async () => {
    const { tenant } = await newTenant(owner);
    expect(await emissions(app, tenant)).toMatchObject({
      seq: 0,
      publishedAt: null,
      total: { ttwCo2eKg: "0.000000", wtwCo2eKg: null, legs: 0 },
      groups: [],
    });
  });

  it("refuse a publication that does not exist", async () => {
    const { tenant } = await newTenant(owner);
    await expect(emissions(app, tenant, { seq: 7 })).rejects.toThrow("no publication 7");
  });

  it("filter by activity date and group by month", async () => {
    const { tenant } = await newTenant(owner);
    const legs = ["2025-05-31", "2025-06-01", "2025-06-30", "2025-07-01"].map((activityDate, i) =>
      leg(`${i}`, "1", { activityDate }),
    );
    await saveShipment(app, tenant, shipment({ legs }));
    const june = await emissions(app, tenant, {
      from: "2025-06-01",
      to: "2025-07-01",
      groupBy: "month",
    });
    expect(june.groups.map(({ key, legs: count }) => [key, count])).toEqual([["2025-06", 2]]);
    // Summaries know whole months only; these periods need the entries.
    const from = await emissions(app, tenant, { from: "2025-06-02" });
    const to = await emissions(app, tenant, { to: "2025-06-02" });
    expect([from.total.legs, to.total.legs]).toEqual([2, 2]);
  });
});
