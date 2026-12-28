# 2. Keep fuel burnt and fuel production apart, and never call a part a total

Date: 2026-12-28. Status: accepted.

## Context

GLEC v3.3 (Section 1, Chapter 1) asks for well-to-wheel emissions: running the vehicle (tank-to-wheel, TTW) plus producing and supplying its energy (well-to-tank, WTT). Publishers differ in what they provide:

- The UK Government set publishes the two in separate tables.
- The US EPA hub publishes freight factors for fuel burnt only, and says so beneath the table.

A spreadsheet that multiplies activity by "the factor" mixes the two without warning. On the UK's average articulated lorry, leaving out fuel production understates the result by about a fifth.

## Options considered

1. **Add the two factors on import** and store one number. Simple, and the sum is not a figure anyone published, so it cannot be traced to a source line.
2. **Fill a missing WTT from another publisher.** Gives a complete-looking number built from two methods, two regions and two years.
3. **Calculate the stages separately, and give a well-to-wheel total only when both exist.**

## Decision

Option 3. Each stage has its own factor, its own rounded amount and its own line in the lineage. If the factor set has no WTT factor, the total is null. If any element of a chain has no total, the chain has none either. Both stages must come from the same factor set and expect the same kind of distance.

The same caution applies to every gap: the engine returns a refusal with a reason. It does not fall back to a similar vehicle, another year or another publisher.

## Consequences

- US EPA results are shown as fuel burnt only, and cannot be added to a UK total by accident.
- Users see refusals and incomplete totals where a spreadsheet would show a number.
- Electric and plug-in vans do not fit the UK's two tables: generation is published where fuel burnt normally stands, and grid losses separately again. They are left out of the bundled set until the method handles them.
