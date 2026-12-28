/**
 * SYNTHETIC factors, invented for tests and named so. None of them describes a real vehicle, and
 * none may be copied into a factor set.
 */
import type { Factor, HubOperation, TransportLeg } from "../../src/index.ts";

export const factor = (over: Partial<Factor> = {}): Factor => ({
  id: "synthetic-road-ttw",
  factorSet: "synthetic-1",
  mode: "road",
  category: "synthetic/lorry",
  stage: "ttw",
  value: "0.1",
  unit: "kgCO2e/tonne-km",
  distance: { basis: "actual", stated: true },
  quality: "default",
  validFrom: "2025-01-01",
  validTo: "2026-01-01",
  sourceRef: "synthetic",
  ...over,
});

export const wtt = (over: Partial<Factor> = {}): Factor =>
  factor({ id: "synthetic-road-wtt", stage: "wtt", value: "0.02", ...over });

export const hubFactors: readonly Factor[] = (["ttw", "wtt"] as const).map((stage) =>
  factor({
    id: `synthetic-hub-${stage}`,
    mode: "hub",
    category: "synthetic/warehouse",
    stage,
    value: stage === "ttw" ? "1.5" : "0.5",
    unit: "kgCO2e/tonne",
    distance: null,
  }),
);

export const leg = (over: Partial<TransportLeg> = {}): TransportLeg => ({
  kind: "transport",
  id: "leg-1",
  mode: "road",
  category: "synthetic/lorry",
  mass: { value: "10", unit: "tonne", quality: "primary" },
  distance: { value: "250", unit: "km", basis: "actual", quality: "primary" },
  activityDate: "2025-06-15",
  ...over,
});

export const hub = (over: Partial<HubOperation> = {}): HubOperation => ({
  kind: "hub",
  id: "hub-1",
  category: "synthetic/warehouse",
  mass: { value: "10", unit: "tonne", quality: "primary" },
  activityDate: "2025-06-15",
  ...over,
});
