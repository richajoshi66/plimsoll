# 16. Generate the SDK's methods and types, and write its behaviour by hand

Date: 2026-12-28. Status: accepted.

## Context

Programs that use the API should not have to build addresses, know which requests are safe to repeat, or check signatures themselves. The API has a contract in `openapi.json`. A client written beside it would drift away from it.

## Options considered

1. **A full generator** such as openapi-generator. It writes thousands of lines in a style of its own, and needs Java.
2. **Types only**, and callers use `fetch`. No drift, but every caller writes the same code for limits, errors and paging.
3. **`openapi-fetch`**, a small client on generated types. Good, but calls are written as addresses, and a published package would have a dependency for about a hundred lines.
4. **Generate the types and a table of operations**, and write one function that carries out any row of the table.

## Decision

Option 4, in `packages/sdk`.

- The types come from openapi-typescript. A script of about 90 lines writes the table and one documented method for each operation. A test fails when either differs from the contract.
- **Only operations that a key can open become methods.** Managing keys and webhooks is for people.
- **It repeats a request only when that is safe.** A request over the limit was not carried out, so it is repeated after the time the API asks for. After a network fault or a 502, 503 or 504, only reading is repeated, because a write may have arrived.
- It checks webhook signatures with Web Crypto, and is tested with the example from the Standard Webhooks documentation.
- It has no dependencies. CI packs it, unpacks it elsewhere and calls a server with it.
- The web app takes its types from here, so there is one generated copy.

## Consequences

- **It is not published to npm.** That comes later; until then it can be packed with `pnpm pack`.
- Method names are the `operationId`s in the contract, so renaming one breaks callers.
- The caller names the parameter for paging, because lists differ: `after` in one, `before` in another. The types allow only names that the list has.
