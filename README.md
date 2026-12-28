# Plimsoll

An auditable freight emissions ledger: every reported number traces back to its shipment, its method and the exact emission factor used.

> A portfolio project under active development. The method is aligned with ISO 14083 through the GLEC Framework. It is not certified or audited, and it is not carbon accounting advice.

Shippers now ask forwarders for the emissions of each shipment, and many answers come from spreadsheets. The totals cannot be traced to their inputs, the factors carry no dates, and when a factor is updated, last year's report changes without anyone noticing. Plimsoll is being built so that a number can always answer two questions: why is it this, and what did it say in March?

**Status: the calculation engine is built.** The ledger, the API, imports and the web app are not built yet, and nothing is deployed.

## What works now

Every line below is enforced by a test or check that runs in CI.

- **A pure calculation engine** ([packages/engine](packages/engine)): mass × distance × intensity for road, rail, sea, air, inland waterways and hubs. It reads no clock, network, environment or randomness, and lint keeps it that way.
- **Exact arithmetic.** Quantities are fractions of whole numbers. An emission is rounded once, to 6 decimals of a kilogram, so a total always equals the sum of its rows ([ADR 1](docs/adr/0001-exact-fractions-and-one-rounding.md)).
- **No partial totals.** Fuel burnt and fuel production are separate lines, each with its own factor. If one is missing, there is no total ([ADR 2](docs/adr/0002-two-stages-and-no-partial-totals.md)).
- **No detour counted twice.** Every factor says which kind of distance it expects, and adjustments and assumptions are part of the result ([ADR 3](docs/adr/0003-reconcile-distances-explicitly.md)).
- **Refusals instead of guesses.** A missing, ambiguous or mismatched factor is reported with a reason. Nothing is substituted.
- **486 published factors** from the UK Government (2025 and 2026) and the US EPA (2025), each with its source, version, licence and validity ([packages/factors](packages/factors/README.md), [ADR 4](docs/adr/0004-bundle-only-openly-licensed-factors.md)).
- **Repeatable results.** The same inputs give the same answer and the same hash, in any order. A separate Python calculation agrees with the engine on every digit and input hash of 11 golden vectors.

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

Node 24 and pnpm 10.

```sh
pnpm install
pnpm test
python tools/check_vectors.py
```

## Limitations

- The bundled factors are national averages, so every result that uses them is graded `default`, the lowest of the three data-quality grades.
- There are no bundled factors for hubs, inland waterways, or electric and plug-in vans. Those legs are refused unless a user supplies a factor.
- US EPA factors cover fuel burnt only, so they never produce a full total.
- For everything except UK air freight, the kind of distance behind a factor is our reading, not the publisher's statement. Results say so.
- The golden vectors prove the arithmetic. They do not prove that we read the method correctly; the GLEC sections are cited in the code so that a reader can check.

## Licence

Apache-2.0 for the software. The emission factors keep their publishers' terms: see [NOTICE](NOTICE).

Contains public sector information licensed under the Open Government Licence v3.0.
