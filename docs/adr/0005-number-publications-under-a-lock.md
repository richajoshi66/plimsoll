# 5. Number publications under a lock, and pin reports to the number

Date: 2026-12-28. Status: accepted.

## Context

A report read in March must give the same total when it is asked for again in June. Entries are never edited; a recalculation adds entries that supersede older ones. Two things can still change the past.

**A supersession judged as of today.** If "current" means "nothing supersedes it", an entry superseded this morning vanishes from last month's total as well.

**A late commit.** `recorded_at DEFAULT now()` is the time the transaction *started*:

| Time | Calculation | Report |
|---|---|---|
| 10:00 | begins; `now()` is 10:00 from here on | |
| 10:05 | still running, invisible to others | reads "as of 10:05": 0 kg |
| 10:10 | commits rows marked 10:00 | |
| 10:15 | | reads "as of 10:05" again: 100 kg |

`clock_timestamp()` narrows the gap and does not close it: a row can have its time and still be uncommitted.

## Options considered

1. **Filter on `recorded_at`.** Fails as above. A test in `time-travel.test.ts` reproduces it.
2. **A database sequence as the number.** Numbers are handed out before commit, so 8 can become visible before 7. A report pinned to 8 then changes when 7 arrives.
3. **Run everything `SERIALIZABLE`.** It guarantees that some serial order exists, not that the order matches the times on the rows. Long calculations would also be aborted and repeated.
4. **Save a snapshot of every report.** Safe for saved reports, but it cannot answer for a moment at which nobody saved one, or explain a difference leg by leg.
5. **One row per tenant holds the last number, and publishing locks it until commit.**

## Decision

Option 5. A run calculates first and publishes last. Inserting the publication locks the tenant's head row, *then* reads the clock, and takes the next number. The lock lasts until commit, so numbers, times and commits have the same order.

- An entry counts at publication S if it was published at or before S and no successor was published at or before S (`ledger_at`).
- Reports are pinned to a number and return it. Asking for "latest" also returns the number.
- "As of 10:05" is turned into a number by `ledger_seq_at`. It takes the same lock in shared mode, so it waits for a publication that has its time but has not committed. Any later publication gets a later time.
- The database assigns the number, time and transaction, and accepts entries only from the transaction that made the publication. A closed publication cannot be added to.
- Three constraints keep each leg's entries in one unbranched chain. When two runs replace the same entry, the second fails on a constraint and is calculated again.

Reading the clock in a separate statement after the lock is deliberate. Within one `UPDATE`, the clock could be read before the wait. A test fails if the two are merged.

## Consequences

- Publications of one tenant queue for the length of an insert and a commit. Other tenants are not affected. A very large publication would hold the lock for longer; milestone 3 measures this.
- Reports pinned to a number, `latest` included, never wait.
- If the server's clock is set back, publication times still rise, but a moment already asked about could later resolve to a newer publication. The number has no such weakness, so a report that matters should quote its number.
- Transaction ids start again if a dump is restored into a new cluster. An old publication could then, in theory, match a new transaction. After such a restore, start the new cluster beyond the old transaction id (`pg_resetwal -x`).
- An administrator can switch off triggers. This protects against mistakes and against the application, not against the person who runs the database.
