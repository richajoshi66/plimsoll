/**
 * Fills an empty database with a demonstration ledger. The customers, shipments, weights and
 * distances are INVENTED. The factors are the published ones, loaded in the order in which their
 * publisher released them, so what the ledger says about each moment follows from real editions.
 *
 * Everything goes through the API. Afterwards the publication times are set back, or the whole
 * story would lie within one minute. Only the owner of the tables can do that, by switching the
 * append-only triggers off: the ledger is protected from the application, not from its owner.
 */
import {
  createTenant,
  createUser,
  loadFactorSets,
  type Pool,
  runNextJob,
  transaction,
} from "@plimsoll/db";
import { FACTOR_SETS } from "@plimsoll/factors";

import { createApp } from "../src/app.ts";
import { COLUMNS } from "../src/imports/csv.ts";
import { HANDLERS } from "../src/jobs.ts";

export const DEMO_TENANT = "Demo Forwarding (invented data)";

const CUSTOMERS = [
  ["C-101", "Alderfinch Homeware"],
  ["C-102", "Brightwater Cycles"],
  ["C-103", "Corvane Instruments"],
  ["C-104", "Dunmarsh Foods"],
  ["C-105", "Eastmoor Textiles"],
  ["C-106", "Fennelgate Paper"],
] as const;

/** Some customers ship more than others. */
const SHARES = [0, 1, 0, 2, 3, 0, 4, 1, 5, 3];

type Leg = readonly [mode: string, category: string, km: number];
const LORRY = "hgv-non-refrigerated-all-diesel/articulated-over-33t/average-laden";
const RIGID = "hgv-non-refrigerated-all-diesel/rigid-over-7.5-tonnes-17-tonnes/average-laden";
const ROUTES: readonly {
  readonly from: string;
  readonly to: string;
  readonly tonnes: readonly [least: number, most: number];
  readonly legs: readonly Leg[];
}[] = [
  { from: "Felixstowe", to: "Leeds", tonnes: [6, 24], legs: [["road", LORRY, 340]] },
  { from: "Bristol", to: "Norwich", tonnes: [2, 6], legs: [["road", RIGID, 370]] },
  {
    from: "Southampton",
    to: "Glasgow",
    tonnes: [10, 25],
    legs: [
      ["rail", "rail/freight-train", 690],
      ["road", LORRY, 25],
    ],
  },
  {
    from: "Rotterdam",
    to: "Birmingham",
    tonnes: [8, 24],
    legs: [
      ["sea", "cargo-ship/roro-ferry/average", 205],
      ["road", LORRY, 270],
    ],
  },
  {
    from: "Shanghai",
    to: "Manchester",
    tonnes: [5, 22],
    legs: [
      ["sea", "cargo-ship/container-ship/8000-plus-teu", 19_500],
      ["road", LORRY, 380],
    ],
  },
  {
    from: "Frankfurt",
    to: "Edinburgh",
    tonnes: [0.2, 1.8],
    legs: [
      ["air", "freight-flights/short-haul-to-from-uk/with-rf", 1080],
      ["road", RIGID, 15],
    ],
  },
];

interface Row {
  readonly n: number;
  readonly day: string;
  readonly tonnes: string;
  readonly legs?: number;
}

/** The nth shipment, always the same. Neighbours differ in customer, route and weight. */
function lines({ n, day, tonnes, legs }: Row): string[] {
  const route = ROUTES[(n * 5 + Math.floor(n / 6)) % ROUTES.length];
  const [ref, name] =
    CUSTOMERS[SHARES[(n * 3 + Math.floor(n / 10)) % SHARES.length] ?? 0] ?? CUSTOMERS[0];
  if (!route) throw new Error("no such route");
  return route.legs
    .slice(0, legs)
    .map(([mode, category, km], i) =>
      [
        `SH-${10_000 + n}`,
        ref,
        name,
        route.from,
        route.to,
        `${i + 1}`,
        mode,
        category,
        tonnes,
        "tonne",
        "primary",
        `${km}`,
        "km",
        mode === "air" ? "gcd" : "sfd",
        "modelled",
        day,
      ].join(","),
    );
}

const PER_MONTH = 24;
function month(year: number, m: number): Row[] {
  return Array.from({ length: PER_MONTH }, (_, i) => {
    const n = ((year - 2025) * 12 + m) * PER_MONTH + i;
    const [least, most] = ROUTES[(n * 5 + Math.floor(n / 6)) % ROUTES.length]?.tonnes ?? [1, 2];
    const share = ((n * 7919) % 101) / 100;
    const day = `${year}-${String(m).padStart(2, "0")}-${String(1 + ((i * 7) % 28)).padStart(2, "0")}`;
    return { n, day, tonnes: (least + (most - least) * share).toFixed(1) };
  });
}
const csv = (rows: readonly Row[]): string =>
  [COLUMNS.join(","), ...rows.flatMap(lines)].join("\n");

export async function seedDemo(
  owner: Pool,
  pool: Pool,
  account: { readonly email: string; readonly password: string },
): Promise<void> {
  const edition = async (id: string): Promise<void> => {
    await loadFactorSets(
      owner,
      FACTOR_SETS.filter((set) => set.id === id),
    );
  };
  const tenantId = await createTenant(owner, DEMO_TENANT, "uk-ghg");
  await createUser(owner, { ...account, tenantId, role: "admin" });

  const api = createApp({ pool, log: () => undefined, webhookKey: Buffer.alloc(32) });
  let cookie = "";
  const call = async (path: string, type: string, body: string): Promise<Response> => {
    const headers = { cookie, "content-type": type };
    const response = await api.request(`/v1${path}`, { method: "POST", headers, body });
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
    return response;
  };
  const read = async (path: string): Promise<Record<string, unknown>> =>
    (await (await api.request(`/v1${path}`, { headers: { cookie } })).json()) as Record<
      string,
      unknown
    >;
  const work = async (): Promise<void> => {
    while (await runNextJob({ pool, handlers: HANDLERS, log: () => undefined }));
  };
  const login = await call("/session", "application/json", JSON.stringify(account));
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";

  /** When each publication is said to have been made. */
  const times: { from: number; moment: string }[] = [];
  const at = async (moment: string, act: () => Promise<unknown>): Promise<void> => {
    const { seq } = await read("/emissions");
    times.push({ from: Number(seq) + 1, moment });
    await act();
    await work();
  };
  const upload = (name: string, rows: readonly Row[]) => () =>
    call(`/imports?file_name=${name}`, "text/csv", csv(rows));

  await edition("uk-ghg-2025");
  await at(
    "2025-10-06T08:12:00Z",
    upload(
      "2025-q3.csv",
      [7, 8, 9].flatMap((m) => month(2025, m)),
    ),
  );
  await at(
    "2026-01-12T09:40:00Z",
    upload(
      "2025-q4.csv",
      [10, 11, 12].flatMap((m) => month(2025, m)),
    ),
  );
  // No edition covers 2026 yet, so these are refused and the ledger has no full total.
  await at(
    "2026-04-09T07:55:00Z",
    upload(
      "2026-q1.csv",
      [1, 2, 3].flatMap((m) => month(2026, m)),
    ),
  );
  await edition("uk-ghg-2026");
  await at("2026-08-04T10:05:00Z", () =>
    call("/calc-runs", "application/json", '{"from":"2026-01-01","to":"2027-01-01"}'),
  );
  const later = [4, 5, 6, 7, 8, 9].flatMap((m) => month(2026, m));
  // One weight with its decimal point in the wrong place: a typing error, found next month.
  const wrong = later.find(({ n }) => lines({ n, day: "", tonnes: "" })[0]?.includes("Shanghai"));
  if (!wrong) throw new Error("the demonstration lost its mistake");
  const typo = { ...wrong, tonnes: (Number(wrong.tonnes) * 10).toFixed(1) };
  await at(
    "2026-10-07T08:30:00Z",
    upload(
      "2026-q2-q3.csv",
      later.map((row) => (row === wrong ? typo : row)),
    ),
  );
  await at("2026-11-18T13:20:00Z", upload("weight-correction.csv", [wrong]));
  // The last leg of this one was carried by the customer's own lorry.
  const shorter = later.find(
    ({ n }) => lines({ n, day: "", tonnes: "" }).length > 1 && n > wrong.n,
  );
  if (shorter) {
    await at("2026-12-02T15:45:00Z", upload("own-collection.csv", [{ ...shorter, legs: 1 }]));
  }
  for (const { id } of FACTOR_SETS) await edition(id);

  await transaction(owner, async (tx) => {
    const tables = ["publications", "ledger_heads"];
    for (const table of tables) {
      await tx.query(`ALTER TABLE ${table} DISABLE TRIGGER USER, NO FORCE ROW LEVEL SECURITY`);
    }
    for (const { from, moment } of times) {
      await tx.query(
        `UPDATE publications SET published_at = $3::timestamptz + (seq - $2) * interval '1 second'
          WHERE tenant_id = $1 AND seq >= $2`,
        [tenantId, from, moment],
      );
    }
    await tx.query(
      `UPDATE ledger_heads SET published_at =
         (SELECT max(published_at) FROM publications WHERE tenant_id = $1) WHERE tenant_id = $1`,
      [tenantId],
    );
    for (const table of tables) {
      await tx.query(`ALTER TABLE ${table} ENABLE TRIGGER USER, FORCE ROW LEVEL SECURITY`);
    }
  });
}
