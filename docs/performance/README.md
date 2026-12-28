# Performance

The second of two runs at **100,000 legs** (50,000 shipments), both on 2026-12-28. The data is synthetic. Raw figures: [baseline-100k.json](baseline-100k.json).

**Hardware:** a laptop with an Intel Core i7-1355U (12 threads) and 24 GB of memory, on Windows 10, in normal use at the time. PostgreSQL 18.6 on the same machine with its default 128 MB of shared buffers, and a write-ahead log limited to 128 MB to save disk space, which makes writing slower. The API ran inside the measuring process, so no network is included.

The targets were set after the first run, for this size and this hardware. Those for the lists were set after the second, which was the first to include them.

| What | Result | Target |
|---|---|---|
| Upload and import a file | 111,841 legs per minute (54 s) | at least 60,000 per minute |
| Recalculate everything, nothing changed | 16 s | under 30 s |
| Recalculate everything, every leg changed | 45 s | under 60 s |
| of which publishing, with the ledger locked | 21 s | **under 5 s: missed** |
| Totals by customer, p95 | 61 ms | under 200 ms |
| The same as of before the correction, p95 | 59 ms | under 200 ms |
| Totals by lane for one month, p95 | 15 ms | under 200 ms |
| Shipments of one customer, p95 | 95 ms | under 200 ms |
| All shipments, largest first, p95 | 991 ms | under 1.5 s |
| History of 100 publications, p95 | 8 ms | under 200 ms |
| What changed, with every leg changed, p95 | 2.7 s | **under 1 s: missed** |
| Lineage of one shipment, p95 | 32 ms | under 200 ms |
| Memory of the process, at most | 313 MB | under 512 MB |
| Two recalculations give the same run hash | yes | yes |

Latencies are from 20 requests, one after another. There was no other load.

**How far to trust this.** It is a laptop that was also doing other things and slows down when it is warm. The first run, with the same code for imports and recalculation, reached 73,673 legs per minute, and held the lock for 25 s. Read the figures as orders of magnitude.

The two runs used separate databases and gave the same run hashes for the same 100,000 legs.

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
