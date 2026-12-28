# Plimsoll

An auditable freight emissions ledger: every reported number traces back to its shipment, its method and the exact emission factor used.

> A portfolio project under active development. The method is aligned with ISO 14083 through the GLEC Framework. It is not certified or audited, and it is not carbon accounting advice.

Shippers now ask forwarders for the emissions of each shipment, and many answers come from spreadsheets. The totals cannot be traced to their inputs, the factors carry no dates, and when a factor is updated, last year's report changes without anyone noticing. Plimsoll is being built so that a number can always answer two questions: why is it this, and what did it say in March?

**Status: the calculation engine, the ledger, the API, file imports, the web app, webhooks, the SDK and the infrastructure code are built.** The SDK is not published to npm. Nothing is deployed: the Terraform code, the preview environments and the release script have never run against a real account.

![The ledger as it stood on 9 April 2026: 120 of 360 legs had no factor, so there was no total](docs/images/time-travel.png)

The shipments in the pictures are invented. The factors are the published ones. In April 2026 no edition covered 2026 yet, so the ledger said that it had no total. The red line moves through its history, and [the page for one shipment](docs/images/lineage.png) writes out the calculation with the source of each factor.

## What works now

Every line below is enforced by a test or check that runs in CI.

- **A pure calculation engine** ([packages/engine](packages/engine)): mass × distance × intensity for road, rail, sea, air, inland waterways and hubs. It reads no clock, network, environment or randomness, and lint keeps it that way.
- **Exact arithmetic.** Quantities are fractions of whole numbers. An emission is rounded once, to 6 decimals of a kilogram, so a total always equals the sum of its rows ([ADR 1](docs/adr/0001-exact-fractions-and-one-rounding.md)).
- **No partial totals.** Fuel burnt and fuel production are separate lines, each with its own factor. If one is missing, there is no total ([ADR 2](docs/adr/0002-two-stages-and-no-partial-totals.md)).
- **No detour counted twice.** Every factor says which kind of distance it expects, and adjustments and assumptions are part of the result ([ADR 3](docs/adr/0003-reconcile-distances-explicitly.md)).
- **Refusals instead of guesses.** A missing, ambiguous or mismatched factor is reported with a reason. Nothing is substituted.
- **486 published factors** from the UK Government (2025 and 2026) and the US EPA (2025), each with its source, version, licence and validity ([packages/factors](packages/factors/README.md), [ADR 4](docs/adr/0004-bundle-only-openly-licensed-factors.md)).
- **Repeatable results.** The same inputs give the same answer and the same hash, in any order. A separate Python calculation agrees with the engine on every digit and input hash of 11 golden vectors.
- **A past report cannot change.** Every report is pinned to a publication number. An entry superseded today still counts in last month's total, and a calculation that commits late cannot slip in behind a report ([ADR 5](docs/adr/0005-number-publications-under-a-lock.md)).
- **Differences are explained.** Two reports can be compared leg by leg: activity corrected, factor changed, method changed, added or removed. The listed differences add up to the change in the total.
- **An append-only ledger.** The database refuses updates and deletes, also from the role that owns the tables. Refusals and removals are entries too.
- **Tenants kept apart by the database**, with forced row-level security tested as the application's own role ([ADR 6](docs/adr/0006-isolate-tenants-in-the-database.md)).
- **An API with a contract** ([openapi.json](apps/api/openapi.json)): sign in, send shipments, and read totals, the shipments behind them, changes and lineage, now or as of an earlier moment. A test suite built from the contract tries every operation without a session and as another tenant ([ADR 8](docs/adr/0008-sessions-in-the-database.md)).
- **API keys that open only what they name.** Each operation in the contract lists the scopes that open it, and the API enforces that list. Tests try every operation with the wrong scopes. The ledger records which key published an entry ([ADR 14](docs/adr/0014-api-keys-and-rate-limits.md)).
- **A generated SDK** ([packages/sdk](packages/sdk)) with a method for every operation that a key can open. It waits when it meets a limit and repeats only what is safe to repeat. CI packs it and uses it outside this repository ([ADR 16](docs/adr/0016-generated-sdk.md)).
- **Signed webhooks.** An event is written in the transaction of the change it reports, retried for about 31 hours and can be replayed. Customers' addresses can reach only the public internet ([ADR 15](docs/adr/0015-webhooks.md)).
- **Built to be hosted without a server.** The API builds into one function that works on its queue after each answer, so no process has to poll. A test runs the built file and imports through it ([ADR 17](docs/adr/0017-host-without-a-server.md)).
- **Infrastructure as code** ([infra](infra/README.md)): Terraform for the database and hosting, validated and planned with mocked providers. This shows what it asks for, not that the providers accept it.
- **Rate limits** for each person, each key and each address that signs in, also when the requests come at the same moment.
- **Recalculation in the background.** It survives a crash of its worker, and its changes appear together or not at all ([ADR 9](docs/adr/0009-queue-jobs-in-postgresql.md)).
- **CSV imports that can be repeated.** The file is read as a stream. A shipment with a faulty row is rejected as a whole and listed by line and column; the others are saved. The import page follows the progress and lists the rows to correct. Importing the file again changes nothing ([ADR 10](docs/adr/0010-stage-imports-in-the-database.md)).
- **A web app in which every number leads to its source**: from the total to a customer, lane, mode or month, to the shipments behind it, to the written-out calculation with the publisher's row. Tests in a real browser follow that path and multiply the numbers again.
- **Time travel with a hand on it.** Moving the line shows what was reported then, and a page explains what changed since, by cause. The moment is part of the address, so a link shows what its sender saw.
- **Accessible.** axe finds no violations of WCAG 2.2 AA on any page, in light and dark. Automated checks find only part of all problems.
- **The web app has no database access.** It uses the public API with the visitor's session ([ADR 12](docs/adr/0012-web-app-on-the-public-api.md)).
- **Fast totals for any point in time**, from summary rows that a random-history test compares with the entries ([ADR 11](docs/adr/0011-summarise-as-differences.md)).

Measured on a laptop with 100,000 legs: 74,000 and 112,000 legs imported and calculated per minute in two runs, and totals by customer in 61 ms (p95). [Hardware, targets and misses](docs/performance/README.md).

## One leg, end to end

18.5 tonnes in an articulated lorry over 33 tonnes, on a planned 640 km, on 1 March 2026:

| Step | Value | Where it comes from |
|---|---|---|
| Transport activity | 11,840 tonne-km | 18.5 × 640 |
| Distance adjustment | × 1.05 | Planned distance, factor read as built on actual distance |
| Fuel burnt | 974.047200 kg CO2e | 0.07835 per tonne-km, UK 2026, row `27_304_3132_14_1` |
| Fuel production | 223.651680 kg CO2e | 0.01799 per tonne-km, UK 2026, row `28_907_3132_14_1` |
| **Total** | **1,197.698880 kg CO2e** | The sum of the two lines |

The same leg a year earlier uses the 2025 edition and gives 1,181.288640 kg. This is the `road-planned` golden vector.

## Run it

Node 24, pnpm 10 and the PostgreSQL 18 programs. The tests start a cluster of their own in `.data/pg`, on a free port, and leave any installed PostgreSQL service alone. Stop it with `pnpm --filter @plimsoll/db dev-db stop`.

```sh
pnpm install
pnpm test
python tools/check_vectors.py

pnpm dev     # a local database with invented shipments, the API and the web app; prints an account
pnpm e2e     # builds the web app and tests it in the installed Microsoft Edge
```

## Use it from a program

An administrator creates a key on the Developers page.

```ts
import { createClient, pages } from "@plimsoll/sdk";

const plimsoll = createClient({ baseUrl: "http://127.0.0.1:3001", apiKey });
const { seq, total } = await plimsoll.getEmissions({ group_by: "customer" });
for await (const page of pages(plimsoll.listShipments, { seq, mode: "sea" }, "after")) {
  console.log(page.shipments.length);
}
```

## Limitations

- A webhook endpoint that never answers is not switched off, and old deliveries are never deleted.
- An overall intensity mixes planned and driven distances when the shipments do. The page says so; it does not separate them.
- The ledger is append-only for the application. The owner of the database can still switch its triggers off, and the demonstration data does so to set its publication times back.
- The API limits sign-in attempts per email address, so guessing at someone's password also keeps them out for a while. A limit per network address is in the Terraform code, which has never been applied.
- Hosted as designed, files up to 4 MB can be imported. A webhook retry waits for the next request to the API, at worst for the daily one. A long recalculation continues only while requests arrive.
- Publishing a correction of 100,000 legs locks the ledger for 21 to 25 seconds, and new shipments wait. [Performance](docs/performance/README.md) lists this and one other missed target.
- The bundled factors are national averages, so every result that uses them is graded `default`, the lowest of the three data-quality grades.
- There are no bundled factors for hubs, inland waterways, or electric and plug-in vans. Those legs are refused unless a user supplies a factor.
- US EPA factors cover fuel burnt only, so they never produce a full total.
- For everything except UK air freight, the kind of distance behind a factor is our reading, not the publisher's statement. Results say so.
- The golden vectors prove the arithmetic. They do not prove that we read the method correctly; the GLEC sections are cited in the code so that a reader can check.

## Licence

Apache-2.0 for the software. The emission factors keep their publishers' terms: see [NOTICE](NOTICE).

Contains public sector information licensed under the Open Government Licence v3.0.
