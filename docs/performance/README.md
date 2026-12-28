# Performance

One run at **100,000 legs** (50,000 shipments) on 2026-12-28. The data is synthetic. Raw figures: [baseline-100k.json](baseline-100k.json).

**Hardware:** a laptop with an Intel Core i7-1355U (12 threads) and 24 GB of memory, on Windows 10, in normal use at the time. PostgreSQL 18.6 on the same machine with its default 128 MB of shared buffers, and a write-ahead log limited to 128 MB to save disk space, which makes writing slower. The API ran inside the measuring process, so no network is included.

The targets were set after this first measurement, for this size and this hardware.

| What | Result | Target |
|---|---|---|
| Upload and import a file | 73,673 legs per minute (81 s) | at least 60,000 per minute |
| Recalculate everything, nothing changed | 24 s | under 30 s |
| Recalculate everything, every leg changed | 47 s | under 60 s |
| of which publishing, with the ledger locked | 25 s | **under 5 s: missed** |
| Totals by customer, p95 | 68 ms | under 200 ms |
| The same as of before the correction, p95 | 73 ms | under 200 ms |
| Totals by lane for one month, p95 | 21 ms | under 200 ms |
| What changed, with every leg changed, p95 | 4.6 s | **under 1 s: missed** |
| Lineage of one shipment, p95 | 53 ms | under 200 ms |
| Memory of the process, at most | 308 MB | under 512 MB |
| Two recalculations give the same run hash | yes | yes |

Latencies are from 20 requests, one after another. There was no other load.

**How far to trust this.** It is one run on a laptop that was also doing other things and slows down when it is warm. Between runs the same recalculation took from 14 to 24 s. Read the figures as orders of magnitude.

## The two misses

- **The lock while publishing.** After a correction that touches every leg, all entries are inserted while the ledger is locked. Reports go on, but new shipments and "as of" questions wait. Corrections of this size are rare; the wait is still too long for a request.
- **What changed.** Comparing two points in time reads both states of every leg. It is quick when few legs changed and slow when all of them did.

## What the measurement changed

| Found | Before | After |
|---|---|---|
| Totals added up every entry ([ADR 11](../adr/0011-summarise-as-differences.md)) | 950 ms | 44 ms (median) |
| Each recalculation chunk read the whole ledger, because its size was misjudged after an import | 5 s for 20,000 legs | 3 s, and the cost of a chunk no longer grows with the ledger |

Two other changes, one-row lookups during imports and choosing the listed changes before building their details, made no difference beyond the variation between runs.

## Not run yet

- **One million legs.** The script takes any size: `pnpm --filter @plimsoll/api baseline 1000000`. It needs about 8 GB of free disk space and refuses to start with less.
- Several users at once (k6), which is planned for milestone 6.
