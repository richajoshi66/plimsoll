# 11. Summarise the ledger as differences per publication

Date: 2026-12-28. Status: accepted.

## Context

The first measurement at 100,000 legs, after one correction of every leg (200,000 entries), gave about 950 ms (median) for the totals by customer. A dashboard asks for several such totals at once.

## Options considered

1. **A table of current totals, updated in place.** Fast for today and useless for "as of March", which is the point of this project.
2. **Materialised views.** The same, and stale until refreshed.
3. **A full set of totals per publication.** Answers any point in time, and repeats every unchanged figure for each publication.
4. **The difference each publication made.** Adding the differences up to publication S gives the total at S.

## Decision

Option 4, in `rollup_deltas`: one row per publication, dimension (customer, lane or mode), key and month.

- A trigger on the ledger writes the rows in the same transaction: plus the new entries, minus the ones they replace. No code path can forget it, and the application has no right to write them.
- Rows are never changed, so a past total stays fixed here as well.
- A period that does not begin and end with a month is added up from the entries, as before.
- A property test compares both ways for random histories, at every publication and for every grouping.

## Consequences

- Measured on the same laptop: 950 ms became 44 ms. The [performance page](../performance/README.md) has the figures.
- The trigger adds work to every publication.
- Many small publications give many rows. A ledger fed one shipment at a time has up to three rows per shipment and month, so it gains less. Older differences could be merged, at the price of the points in time between them. That is not built.
- Two filters at once (one customer's lanes, for example) still need the entries.
