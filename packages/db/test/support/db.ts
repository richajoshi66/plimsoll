import type { Factor, TransportLeg } from "@plimsoll/engine";
import type { FactorSet } from "@plimsoll/factors";
import { afterAll, inject } from "vitest";

import {
  createDatabase,
  createPool,
  createTenant,
  loadFactorSets,
  type Pool,
  type ShipmentInput,
} from "../../src/index.ts";

/** Filled in by global-setup.ts. */
declare module "vitest" {
  interface ProvidedContext {
    adminUrl: string;
    ownerUrl: string;
    appUrl: string;
  }
}

function open(url: string): Pool {
  const pool = createPool(url);
  afterAll(() => pool.end());
  return pool;
}

/** The three roles. Everything a request does must be tested through `app`. */
export const pools = (): { app: Pool; owner: Pool; admin: Pool } => ({
  app: open(inject("appUrl")),
  owner: open(inject("ownerUrl")),
  admin: open(inject("adminUrl")),
});

/** A database of its own, for checks that lock whole tables or must start from nothing. */
export async function withFreshDatabase(
  admin: Pool,
  work: (owner: Pool) => Promise<void>,
): Promise<void> {
  const name = `plimsoll_test_fresh_${process.pid}_${Date.now()}`;
  await createDatabase(admin, name);
  const url = new URL(inject("ownerUrl"));
  url.pathname = `/${name}`;
  const owner = createPool(url.href, 2);
  try {
    await work(owner);
  } finally {
    await owner.end();
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
  }
}

let families = 0;
/** A family of SYNTHETIC factors of its own, so test files do not see each other's editions. */
export const newFamily = (): string => {
  families += 1;
  return `synthetic-${process.pid}-${families}x`;
};

export function syntheticSet(
  id: string,
  value: string,
  valid: { from: string; to: string | null } = { from: "2025-01-01", to: "2026-01-01" },
): FactorSet {
  const factor = (stage: "ttw" | "wtt", kg: string): Factor => ({
    id: `${id}/${stage}`,
    factorSet: id,
    mode: "road",
    category: "synthetic/lorry",
    stage,
    value: kg,
    unit: "kgCO2e/tonne-km",
    distance: { basis: "actual", stated: true },
    quality: "default",
    validFrom: valid.from,
    validTo: valid.to,
    sourceRef: "SYNTHETIC",
  });
  return {
    id,
    publisher: "SYNTHETIC",
    title: "Invented for tests",
    version: "1",
    published: valid.from,
    sourceUrl: "https://example.invalid",
    sourceSha256: "",
    licence: { name: "none", url: "https://example.invalid" },
    attribution: "SYNTHETIC",
    validity: { ...valid, basis: "convention", note: "" },
    gwp: "none",
    factors: [factor("ttw", value), factor("wtt", "0.02")],
  };
}

/** A tenant with one synthetic edition: 0.1 kg per tonne-km burnt and 0.02 for production. */
export async function newTenant(owner: Pool): Promise<{ tenant: string; family: string }> {
  const family = newFamily();
  await loadFactorSets(owner, [syntheticSet(`${family}-2025`, "0.1")]);
  return { tenant: await createTenant(owner, "Test Forwarding", family), family };
}

/** Publishes a corrected edition in place of the first one. */
export const correctFactors = (owner: Pool, family: string, value: string): Promise<void> =>
  loadFactorSets(owner, [syntheticSet(`${family}-2025-r2`, value)], {
    [`${family}-2025-r2`]: `${family}-2025`,
  });

export const leg = (
  id: string,
  tonnes: string,
  over: Partial<TransportLeg> = {},
): TransportLeg => ({
  kind: "transport",
  id,
  mode: "road",
  category: "synthetic/lorry",
  mass: { value: tonnes, unit: "tonne", quality: "primary" },
  distance: { value: "100", unit: "km", basis: "actual", quality: "primary" },
  activityDate: "2025-06-15",
  ...over,
});

export const shipment = (over: Partial<ShipmentInput> = {}): ShipmentInput => ({
  externalId: "S-1",
  customer: { externalId: "C-1", name: "Customer One" },
  origin: "Hamburg",
  destination: "Vienna",
  legs: [leg("1", "10")],
  ...over,
});
