# 9. Queue jobs in PostgreSQL, and publish a recalculation in one piece

Date: 2026-12-28. Status: accepted.

## Context

Imports and recalculations take longer than a request may. They must survive a crash, run once in effect, and not leave a report half changed.

## Options considered

1. **A hosted job service** (Inngest, Trigger.dev). Dashboards and retries come with it, and so do an account and a second system: a crash between "row saved" and "job sent" loses the job.
2. **Redis with a queue library.** The same gap, and another server to run.
3. **A table in PostgreSQL**, claimed with `FOR UPDATE SKIP LOCKED`.

For what a recalculation publishes:

1. **Each chunk as it is ready.** Simple, but a report read in the middle mixes old and new factors.
2. **Everything in one transaction.** A crash starts it all again.
3. **Calculate in chunks into a waiting table, then publish all of it at once.**

## Decision

The third option in both cases.

- A job is created in the transaction that creates its subject, so neither exists alone.
- Claiming a job hides it for a lease. If the worker dies, the job comes back by itself.
- A job runs in steps. Each step is one transaction that saves its own progress, and it locks its subject. A worker whose lease ran out therefore cannot repeat a step that another has done.
- Attempts are counted from the last progress. After five the job is given up and the tenant sees `failed`.
- A run fixes its factor sets when it starts.
- Publishing takes the ledger's lock, leaves out legs that were corrected since they were calculated, and makes another pass for those.

The handlers know nothing of the queue, so a hosted service could call them instead.

## Consequences

- Idle workers ask once a second.
- One worker does one job at a time. A long import delays the job behind it unless there are more workers. There is no fairness between tenants yet.
- Publishing holds the ledger's lock while all changed entries are inserted. For 100,000 changed entries that took 25 seconds, which is too long: see the [performance page](../performance/README.md).
- The application cannot read the `jobs` table; it calls functions, because a worker must claim jobs of every tenant.
