# 14. Open operations to keys by scope, and count requests in the database

Date: 2026-12-28. Status: accepted.

## Context

Programs send shipments and read totals. They need access without a person's session, limited to what they do, and it must be possible to end that access at once. Nothing limited how often anyone could call the API, or how often a password could be guessed (ADR 8).

## Options considered

For the key:

1. **Signed tokens (JWT) with the scopes inside.** No lookup, but a revoked key works until it expires.
2. **A slow password hash of the key**, or a keyed hash with a secret from the environment. Both protect secrets that can be guessed. A key is 256 random bits, so there is nothing to guess, and a slow hash would be paid on every request.
3. **A random key, stored as SHA-256.**

For the limit:

1. **Counters in memory.** Fast, but each process has its own, and a restart forgets them.
2. **Redis.** The usual choice at a larger size, and another service to run.
3. **Fixed windows in PostgreSQL.** Simple, but twice the allowance fits around the edge of a window.
4. **A token bucket in PostgreSQL**, stored as one timestamp.

## Decision

Option 3 for the key and option 4 for the limit.

- A key starts with `plimsoll_`, so that secret scanners can find one that was committed. This repository's own scan has a rule for it.
- The application role has no rights on `api_keys` and `rate_limits`. As with sessions, it calls functions that answer one question each.
- **The OpenAPI document is the access list.** Each operation names the scopes that open it to a key, and the check reads them from the document. An operation that names none is for people only, so a forgotten line closes an operation instead of opening it. Nobody can manage keys with a key.
- A test takes every operation from the document and tries it with all the scopes that should not open it, and with each one that should.
- Every publication, import and recalculation records the person or the key that asked for it.
- A bucket is stored as the moment at which it is full again. Taking a token moves that moment later by one interval, and is refused if it would then lie further away than the whole burst takes. It is one `INSERT ... ON CONFLICT DO UPDATE ... WHERE`, so two requests cannot both take the last token.
- 20 requests per second for each person and each key, with bursts of 100. Sign-in: 10 attempts for an address, then one a minute. Unknown addresses are counted in the same way, so the limit does not show which ones exist.
- The table is unlogged. After a crash of the database everybody has a full allowance again.

## Consequences

- Each request costs one more short statement.
- **Somebody who keeps guessing at a person's password also keeps that person from signing in.** Existing sessions go on working.
- **There is no limit per network address**, so trying one password on many addresses is not stopped here. Behind the web app the API sees only the web app's address. The place that knows the visitor's address is the edge of the hosting, and a deployment must set that limit there.
- A request with a wrong key costs a lookup and is not counted.
