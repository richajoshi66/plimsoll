# 12. The web app uses the public API, on the server

Date: 2026-12-28. Status: accepted.

## Context

The web app shows the ledger: totals, shipments, lineage, changes. It needs the same isolation between tenants as the API, and its numbers must be the API's numbers.

## Options considered

1. **Next.js server components that call `@plimsoll/db` directly.** One step less per request. But then two programs hold database credentials, and the isolation suite, which is generated from the API's contract, would cover only one of them.
2. **A single-page app that calls the API from the browser.** Clear separation. The browser gets every answer in full, the first page waits for a script, and links to a report show nothing until it has run.
3. **Next.js server components that call the API over HTTP with the visitor's own session.**

## Decision

Option 3.

- The web app has no database access. A lint rule (`web-uses-the-api`) forbids the import, and allows `fetch` in two files only.
- The types come from `openapi.json`. A test fails when they are out of date.
- Numbers stay text until they are written on the page, and are rounded from that text. A JavaScript number would lose digits of a large ledger.
- The publication being read is part of the address. A link shows what its sender saw, and every link on a page keeps the moment.
- An unreadable publication or date is an error, never "the latest": that would be a different report.
- A content security policy with a new nonce per request, without `unsafe-inline`. No page is built in advance, because of the nonce and the session.

## Consequences

- One more network step per request, on the same machine or network.
- Two processes to run and deploy.
- Only the load line, the navigation and the sign-in form send their own scripts to the browser. React and the Next.js router come with them.
