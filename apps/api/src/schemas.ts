/** What requests and responses look like. The OpenAPI document is generated from these. */
import { z } from "@hono/zod-openapi";
import {
  CAUSES,
  DELIVERY_STATUSES,
  EVENTS,
  GROUPINGS,
  IMPORT_STATUSES,
  KEY_STATUSES,
  PUBLICATION_REASONS,
  ROLES,
  RUN_STATUSES,
  SCOPES,
} from "@plimsoll/db";
import { DATA_QUALITY, TRANSPORT_MODES } from "@plimsoll/engine";

import { urlProblem } from "./webhooks.ts";

/** No control characters or broken Unicode: PostgreSQL cannot store some of them. */
const name = z
  .string()
  .min(1)
  .max(200)
  .refine((text) => text.isWellFormed() && !/\p{Cc}/u.test(text), "unusable characters");

/** Text, not a JSON number, so that no digit is lost on the way. */
const quantity = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,6})?$/, "a plain decimal in a string, with at most 6 decimals")
  .refine((text) => /[1-9]/.test(text), "must be above zero")
  .openapi({ example: "18.5" });

const day = z.iso
  .date()
  .refine((text) => text >= "1990-01-01" && text < "2100-01-01", "between 1990 and 2100")
  .openapi({ example: "2026-03-01" });

const kg = z.string().openapi({ example: "974.047200", description: "Kilograms of CO2e" });
const seq = z.coerce.number().int().min(0).max(2_147_483_647);
const moment = z.iso.datetime({ offset: true });
const mass = z.strictObject({
  value: quantity,
  unit: z.enum(["kg", "tonne", "short_ton"]),
  quality: z.enum(DATA_QUALITY),
});

const TransportLeg = z.strictObject({
  kind: z.literal("transport"),
  id: name.openapi({ description: "Your reference, unique within the shipment" }),
  mode: z.enum(TRANSPORT_MODES),
  category: name.openapi({
    example: "hgv-non-refrigerated-all-diesel/articulated-over-33t/average-laden",
  }),
  mass,
  distance: z.strictObject({
    value: quantity,
    unit: z.enum(["km", "mile"]),
    basis: z.enum(["sfd", "gcd", "actual"]),
    quality: z.enum(DATA_QUALITY),
  }),
  activityDate: day,
});
const HubOperation = z.strictObject({
  kind: z.literal("hub"),
  id: name,
  category: name,
  mass,
  activityDate: day,
});

export const ShipmentInput = z
  .strictObject({
    externalId: name,
    customer: z.strictObject({ externalId: name, name }),
    origin: name,
    destination: name,
    legs: z
      .array(z.discriminatedUnion("kind", [TransportLeg, HubOperation]))
      .min(1)
      .max(100),
  })
  .openapi("ShipmentInput");

export const SavedShipment = z
  .object({
    id: z.uuid(),
    revision: z.number().int(),
    seq: z.number().int().nullable().openapi({
      description: "The publication this made, or null when nothing changed",
    }),
    written: z.number().int(),
    unchanged: z.number().int(),
    refused: z
      .number()
      .int()
      .openapi({ description: "Calculated now, without a factor that fits" }),
    runHash: z.string().nullable(),
  })
  .openapi("SavedShipment");

export const Credentials = z
  .strictObject({ email: z.email().max(200), password: z.string().min(1).max(200) })
  .openapi("Credentials");

export const Session = z
  .object({
    userId: z.uuid(),
    email: z.string(),
    tenantId: z.uuid(),
    tenantName: z.string(),
    role: z.enum(ROLES),
  })
  .openapi("Session");

const onePoint = { error: "give a publication number or a moment, not both" };

/** Which state of the ledger to read. */
export const At = z.object({
  seq: seq.optional().openapi({ description: "A publication number from an earlier report" }),
  as_of: moment.optional().openapi({ description: "The ledger as it stood at this moment" }),
});
export const LineageQuery = At.refine((q) => q.seq === undefined || !q.as_of, onePoint);
export const EmissionsQuery = At.extend({
  group_by: z.enum(GROUPINGS).default("customer"),
  from: day.optional().openapi({ description: "First activity date" }),
  to: day.optional().openapi({ description: "Activity dates before this day" }),
}).refine((q) => q.seq === undefined || !q.as_of, onePoint);
export const ChangesQuery = z
  .object({
    from_seq: seq.optional(),
    from_as_of: moment.optional(),
    to_seq: seq.optional(),
    to_as_of: moment.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  })
  .refine((q) => (q.from_seq === undefined) !== !q.from_as_of, {
    error: "give from_seq or from_as_of, and not both",
  })
  .refine((q) => q.to_seq === undefined || !q.to_as_of, onePoint);

const totals = {
  ttwCo2eKg: kg.openapi({ description: "Fuel burnt, over the legs that have a number" }),
  wtwCo2eKg: kg.nullable().openapi({
    description: "Fuel burnt and produced. Null unless every leg has both",
  }),
  tonneKm: z.string(),
  intensityG: z.string().nullable().openapi({
    example: "101.16",
    description: "Grams of CO2e per tonne-km, from the total. Null when there is no total",
  }),
  legs: z.number().int(),
  refused: z.number().int(),
  withoutFuelProduction: z.number().int(),
};
export const EmissionsReport = z
  .object({
    seq: z.number().int().openapi({ description: "Quote this number to get the same report" }),
    publishedAt: z.string().nullable(),
    total: z.object(totals),
    groups: z.array(z.object({ key: z.string(), label: z.string(), ...totals })),
  })
  .openapi("EmissionsReport");

const cursor = z
  .string()
  .regex(/^\d{1,24}\.\d{6}~[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, "not a cursor of this list")
  .transform((text) => {
    const [ttwCo2eKg = "", id = ""] = text.split("~");
    return { ttwCo2eKg, id };
  })
  .openapi({ type: "string" });
export const ShipmentsQuery = At.extend({
  customer: name.optional().openapi({ description: "Your reference for the customer" }),
  lane: z.string().min(1).max(403).optional().openapi({ example: "Hamburg > Vienna" }),
  mode: z.enum([...TRANSPORT_MODES, "hub"]).optional(),
  from: day.optional().openapi({ description: "First activity date" }),
  to: day.optional().openapi({ description: "Activity dates before this day" }),
  after: cursor.optional().openapi({ description: "`next` from the previous page" }),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).refine((q) => q.seq === undefined || !q.as_of, onePoint);
export const ShipmentList = z
  .object({
    seq: z.number().int(),
    publishedAt: z.string().nullable(),
    shipments: z.array(
      z.object({
        id: z.uuid(),
        externalId: z.string(),
        customer: z.object({ externalId: z.string(), name: z.string() }),
        origin: z.string(),
        destination: z.string(),
        firstDate: z.string(),
        ...totals,
      }),
    ),
    next: z.string().nullable().openapi({ description: "Send as `after` for more" }),
  })
  .openapi("ShipmentList");

export const PublicationsQuery = z.object({
  before: seq.optional().openapi({ description: "`next` from the previous page" }),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export const PublicationList = z
  .object({
    publications: z.array(
      z.object({
        seq: z.number().int(),
        publishedAt: z.string(),
        reason: z.enum(PUBLICATION_REASONS),
        factorSetIds: z.array(z.string()),
        methodVersion: z.string(),
        runHash: z.string(),
        total: z
          .object({
            ttwCo2eKg: kg,
            wtwCo2eKg: kg.nullable(),
            legs: z.number().int(),
            refused: z.number().int(),
          })
          .openapi({ description: "The whole ledger after this publication" }),
      }),
    ),
    next: z.number().int().nullable().openapi({ description: "Send as `before` for more" }),
  })
  .openapi("PublicationList");

const ChangeSide = z
  .object({
    status: z.string(),
    ttwCo2eKg: kg.nullable(),
    wttCo2eKg: kg.nullable(),
    ttwFactorId: z.string().nullable(),
    wttFactorId: z.string().nullable(),
    methodVersion: z.string(),
  })
  .openapi("ChangeSide");
export const ChangeReport = z
  .object({
    fromSeq: z.number().int(),
    toSeq: z.number().int(),
    changedLegs: z.number().int(),
    ttwDeltaKg: kg,
    summary: z
      .array(z.object({ causes: z.array(z.enum(CAUSES)), legs: z.number().int(), ttwDeltaKg: kg }))
      .openapi({ description: "All changed legs by cause; the lines add up to the difference" }),
    changes: z.array(
      z.object({
        shipmentId: z.uuid(),
        shipment: z.string(),
        leg: z.string(),
        causes: z.array(z.enum(CAUSES)),
        before: ChangeSide.nullable(),
        after: ChangeSide.nullable(),
        ttwDeltaKg: kg,
      }),
    ),
  })
  .openapi("ChangeReport");

const details = z.record(z.string(), z.unknown());
const LineageAmount = z
  .object({
    co2eKg: kg,
    factor: z.object({
      id: z.string(),
      value: z.string(),
      unit: z.string(),
      validFrom: z.string(),
      validTo: z.string().nullable(),
      sourceRef: z.string(),
      set: details,
    }),
  })
  .openapi("LineageAmount");
export const Lineage = z
  .object({
    id: z.uuid(),
    externalId: z.string(),
    seq: z.number().int(),
    customer: z.object({ externalId: z.string(), name: z.string() }),
    origin: z.string(),
    destination: z.string(),
    wtwCo2eKg: kg.nullable().openapi({ description: "Null unless every leg has a total" }),
    legs: z.array(
      z.object({
        leg: z.string(),
        status: z.string(),
        input: details,
        tonneKm: z.string().nullable(),
        distanceAdjustment: z.string().nullable(),
        ttw: LineageAmount.nullable(),
        wtt: LineageAmount.nullable(),
        wtwCo2eKg: kg.nullable(),
        quality: z.string().nullable(),
        assumptions: z.array(z.string()),
        refusal: z.object({ code: z.string(), message: z.string() }).nullable(),
        methodVersion: z.string(),
        inputHash: z.string().nullable(),
        resultHash: z.string().nullable(),
        publishedSeq: z.number().int(),
        publishedAt: z.string(),
      }),
    ),
  })
  .openapi("Lineage");

export const Period = z
  .strictObject({
    from: day.openapi({ description: "First activity date" }),
    to: day.openapi({ description: "Activity dates before this day" }),
  })
  .refine((p) => p.from < p.to, "from must be before to")
  .openapi("Period");

export const CalcRun = z
  .object({
    id: z.uuid(),
    from: z.string(),
    to: z.string(),
    status: z.enum(RUN_STATUSES),
    factorSetIds: z.array(z.string()),
    calculated: z.number().int(),
    written: z.number().int(),
    seq: z.number().int().nullable().openapi({
      description: "The publication this made; null when nothing changed, or not finished",
    }),
    runHash: z.string().nullable(),
    error: z.string().nullable(),
  })
  .openapi("CalcRun");

export const ImportQuery = z.object({
  file_name: name.default("upload.csv").openapi({ description: "Shown in the list of imports" }),
});
export const Import = z
  .object({
    id: z.uuid(),
    createdAt: z.string(),
    fileName: z.string(),
    status: z.enum(IMPORT_STATUSES),
    sha256: z.string().nullable(),
    ignoredColumns: z.array(z.string()),
    rows: z.number().int(),
    saved: z.number().int().openapi({ description: "Shipments created or corrected" }),
    unchanged: z.number().int(),
    rejected: z.number().int().openapi({ description: "Shipments with a faulty row" }),
    refusedLegs: z.number().int().openapi({ description: "Saved, without a factor that fits" }),
    errors: z.number().int(),
    error: z.string().nullable(),
  })
  .openapi("Import");
export const ImportsQuery = z.object({
  before: z.uuid().optional().openapi({ description: "`next` from the previous page" }),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const ImportList = z
  .object({
    imports: z.array(Import),
    next: z.uuid().nullable().openapi({ description: "Send as `before` for more" }),
  })
  .openapi("ImportList");
export const ImportErrorsQuery = z.object({
  after: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
});
export const ImportErrors = z
  .object({
    errors: z.array(
      z.object({
        n: z.number().int(),
        line: z.number().int().openapi({ description: "Where the row ends in the file" }),
        column: z.string().nullable(),
        message: z.string(),
      }),
    ),
    next: z.number().int().nullable().openapi({ description: "Send as `after` for more" }),
  })
  .openapi("ImportErrors");

export const FactorSets = z
  .object({
    factorSets: z.array(
      z.object({
        id: z.string(),
        family: z.string(),
        current: z.boolean(),
        factors: z.number().int(),
        details,
      }),
    ),
  })
  .openapi("FactorSets");

export const ErrorBody = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      requestId: z.string(),
      issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    }),
  })
  .openapi("Error");

const scopes = z
  .array(z.enum(SCOPES))
  .min(1)
  .openapi({
    description:
      "ledger:read reads everything about shipments and totals; shipments:write sends shipments " +
      "and files; calc-runs:write recalculates a period",
  });
export const NewApiKey = z
  .strictObject({
    name,
    scopes,
    expiresInDays: z.number().int().min(1).max(3650).nullable().default(null),
  })
  .openapi("NewApiKey");
export const CreatedApiKey = z
  .object({
    id: z.uuid(),
    token: z.string().openapi({ description: "The key. It is shown here and never again" }),
  })
  .openapi("CreatedApiKey");
export const ApiKeyList = z
  .object({
    apiKeys: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        prefix: z.string().openapi({ description: "How the key begins, to recognise it" }),
        scopes,
        createdAt: z.string(),
        expiresAt: z.string().nullable(),
        lastUsedAt: z.string().nullable().openapi({ description: "To the minute" }),
        revokedAt: z.string().nullable(),
        status: z.enum(KEY_STATUSES),
      }),
    ),
  })
  .openapi("ApiKeyList");

const events = z.array(z.enum(EVENTS)).min(1);
export const NewWebhook = z
  .strictObject({
    url: z
      .string()
      .max(500)
      .superRefine((text, c) => {
        const message = urlProblem(text);
        if (message) c.addIssue({ code: "custom", message });
      })
      .openapi({ example: "https://example.com/plimsoll" }),
    events,
  })
  .openapi("NewWebhook");
export const CreatedWebhook = z
  .object({
    id: z.uuid(),
    secret: z.string().openapi({ description: "For checking signatures. Shown here only" }),
  })
  .openapi("CreatedWebhook");
export const WebhookList = z
  .object({
    webhooks: z.array(z.object({ id: z.uuid(), url: z.string(), events, createdAt: z.string() })),
  })
  .openapi("WebhookList");
export const DeliveriesQuery = z.object({
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const DeliveryList = z
  .object({
    deliveries: z.array(
      z.object({
        id: z.uuid().openapi({ description: "The webhook-id that the receiver sees" }),
        webhookId: z.uuid(),
        type: z.string(),
        status: z.enum(DELIVERY_STATUSES),
        createdAt: z.string(),
        nextAttemptAt: z.string().nullable(),
        attempts: z.array(
          z.object({
            n: z.number().int(),
            at: z.string(),
            ms: z.number().int(),
            statusCode: z.number().int().nullable(),
            error: z.string().nullable(),
          }),
        ),
      }),
    ),
    next: z.uuid().nullable().openapi({ description: "Send as `before` for more" }),
  })
  .openapi("DeliveryList");
