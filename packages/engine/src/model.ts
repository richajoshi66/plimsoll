/**
 * The domain model. Quantities are decimal strings with a unit, so what is stored, hashed and
 * shown is exactly what was supplied.
 */

export const TRANSPORT_MODES = ["road", "rail", "sea", "air", "inland_waterway"] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];
export type Mode = TransportMode | "hub";

export type MassUnit = "kg" | "tonne" | "short_ton";
export type DistanceUnit = "km" | "mile";

/**
 * What a distance measures. `sfd`: shortest feasible distance. `gcd`: great-circle distance.
 * `actual`: what the vehicle covered. GLEC Framework v3.3, Section 1, Chapter 2.
 */
export type DistanceBasis = "sfd" | "gcd" | "actual";

/** Best first. GLEC Framework v3.3, Section 1, Chapter 2, "Data categories and quality". */
export const DATA_QUALITY = ["primary", "modelled", "default"] as const;
export type DataQuality = (typeof DATA_QUALITY)[number];

/**
 * `ttw`, tank-to-wheel: the vehicle's or hub's own operation. `wtt`, well-to-tank: producing and
 * supplying the energy. GLEC Framework v3.3, Section 1, Chapter 1 requires both.
 */
export type Stage = "ttw" | "wtt";

/** A transport leg: one transport chain element with a mass and a distance. */
export interface TransportLeg {
  readonly kind: "transport";
  readonly id: string;
  readonly mode: TransportMode;
  /** The vehicle, vessel or service class, as named by the factor set. */
  readonly category: string;
  /** Freight mass including the consignor's packaging, excluding pallets and containers. */
  readonly mass: { readonly value: string; readonly unit: MassUnit; readonly quality: DataQuality };
  readonly distance: {
    readonly value: string;
    readonly unit: DistanceUnit;
    readonly basis: DistanceBasis;
    readonly quality: DataQuality;
  };
  /** ISO date on which the activity took place. It decides which factor is valid. */
  readonly activityDate: string;
}

/** A hub operation: transshipment or storage between legs. It has a mass and no distance. */
export interface HubOperation {
  readonly kind: "hub";
  readonly id: string;
  readonly category: string;
  readonly mass: { readonly value: string; readonly unit: MassUnit; readonly quality: DataQuality };
  readonly activityDate: string;
}

export type ChainElement = TransportLeg | HubOperation;

/** The activity one unit of which a factor is published for. Per tonne is for hubs only. */
export type FactorUnit = "kgCO2e/tonne-km" | "kgCO2e/short-ton-mile" | "kgCO2e/tonne";

export interface Factor {
  readonly id: string;
  /** One publisher's one edition, for example `uk-ghg-2026`. */
  readonly factorSet: string;
  readonly mode: Mode;
  readonly category: string;
  readonly stage: Stage;
  /** As published, in the published unit. Never converted, so it can be compared with the source. */
  readonly value: string;
  readonly unit: FactorUnit;
  /**
   * The distance the factor expects; null for hubs. `stated` is false when the publisher does not
   * say and the value is our reading. The result then carries an assumption.
   */
  readonly distance: { readonly basis: DistanceBasis; readonly stated: boolean } | null;
  readonly quality: DataQuality;
  /** Half-open: valid from `from` up to, not including, `to`. Null means no end yet. */
  readonly validFrom: string;
  readonly validTo: string | null;
  /** Where in the source document the value stands. */
  readonly sourceRef: string;
}

export type RefusalCode =
  | "invalid_quantity"
  | "invalid_date"
  | "no_factor"
  | "ambiguous_factor"
  | "unit_mismatch"
  | "distance_basis_mismatch";

/** A calculation the method declines to make. Nothing is estimated in its place. */
export interface Refusal {
  readonly ok: false;
  readonly elementId: string;
  readonly code: RefusalCode;
  readonly message: string;
}

export type Assumption =
  /** The factor's distance basis is our reading; its publisher does not state one. */
  | "factor_distance_basis_assumed"
  /** A general distance adjustment was applied because no specific one was available. */
  | "default_distance_adjustment"
  /** GLEC gives no general adjustment for this mode, so the planned distance was used as it is. */
  | "no_distance_adjustment_available";

export interface Amount {
  readonly co2eKg: string;
  readonly factor: Factor;
}

export interface Calculated {
  readonly ok: true;
  readonly elementId: string;
  readonly methodVersion: string;
  /** Tonne-kilometres for a leg, on the distance supplied; null for a hub. */
  readonly tonneKm: string | null;
  /** The multiplier between the supplied distance and the factor's distance; "1" when none. */
  readonly distanceAdjustment: string;
  readonly ttw: Amount;
  /** Null when the factor set publishes no energy-supply factor. */
  readonly wtt: Amount | null;
  /** `ttw` + `wtt`. Null when `wtt` is missing: a partial figure is never presented as a total. */
  readonly wtwCo2eKg: string | null;
  readonly quality: DataQuality;
  readonly assumptions: readonly Assumption[];
  /** Identifies everything that went in: element, method version and factors. */
  readonly inputHash: string;
  /** Identifies the inputs and the answer together. */
  readonly resultHash: string;
}

export type Result = Calculated | Refusal;
