# 7. Write SQL by hand, and do not partition yet

Date: 2026-12-28. Status: accepted.

## Context

The ledger rests on forced row security, triggers, exclusion constraints, composite foreign keys and a set-returning function. The reports are full joins and grouping sets over that function.

## Options considered

1. **An ORM such as Drizzle**, with raw SQL where it falls short. Here that would be most of the schema and every report, with a second description of the schema to keep in step.
2. **SQL migrations and parameterised queries through `pg`.**

And for storage:

1. **Partition the ledger by activity month from the start.** A unique constraint on a partitioned table must include the partition key. A corrected leg can move to another month, so "superseded only once" could no longer be a constraint.
2. **One table until a measurement shows a need.**

## Decision

The second option in both cases. A small runner applies each file once, under a lock, and refuses a file that changed after it was applied.

## Consequences

- The types of query results are written by hand and are only as good as the tests that run each query.
- If the first load measurement calls for partitions, the uniqueness rule needs another home first.
