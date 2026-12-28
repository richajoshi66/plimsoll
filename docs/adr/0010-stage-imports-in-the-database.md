# 10. Stage imported rows in the database, and accept or reject whole shipments

Date: 2026-12-28. Status: accepted.

## Context

Files come from spreadsheets: rows out of order, commas for decimals, a missing cell on line 40,000. An import must survive a crash and a second upload of the same file, and tell the sender exactly what was wrong.

## Options considered

For the file:

1. **Upload to object storage with a presigned link**, then let a job read it. Suits very large files and hosts that limit request size. It needs an account, a cleanup rule and a second permission model for tenants.
2. **Read the request as a stream into a staging table.** The rows are under the same row-level security as everything else.

For a shipment with one bad row:

1. **Save the good rows.** The bad leg would then be missing from the shipment, and a missing leg means "removed". The total would drop without a word.
2. **Reject the file.** One typing error would block thousands of good shipments.
3. **Reject the shipment, save the others.**

## Decision

Stage in the database, and reject by shipment.

- The upload is parsed by `csv-parse` as it arrives and stored 2,000 rows at a time, each in a short transaction.
- A job reads 1,000 shipments at a time, in order of their reference. The shipments, the errors and the progress are saved in one transaction.
- Each batch is one publication. A report read during an import shows the batches so far, and keeps showing exactly those when it is asked for again.
- Rows are checked by the schema the API uses, so both ways in accept the same things.
- Values are not repaired. `18,5` is refused with advice, because `1,250` could mean two things.

## Consequences

- A host that limits request size needs smaller files, or option 1 for the upload. Only the first step would change.
- The staged rows take space until the import ends.
- A server that dies during an upload leaves an import in the state `receiving` with its rows. Nothing cleans that up yet.
