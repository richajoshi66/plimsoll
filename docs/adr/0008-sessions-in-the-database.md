# 8. Keep sessions in the database, and accounts behind functions

Date: 2026-12-28. Status: accepted.

## Context

People sign in to the web app. Machines will get API keys later. The API is one Hono application, so it can run as a process of its own or inside the web app.

## Options considered

1. **Signed tokens (JWT)** that the server does not store. No lookup per request, but signing out or changing a role does not take effect until the token expires.
2. **A hosted identity provider.** Less to maintain, and an account and a network dependency for a project that should run on one machine.
3. **Random session tokens, stored as hashes in PostgreSQL.**

## Decision

Option 3.

- The cookie holds 32 random bytes; the table holds their SHA-256. The cookie is `__Host-`, `HttpOnly`, `Secure` and `SameSite=Lax`, and lasts 12 hours.
- The role is read from the membership on every request, so a change applies at once.
- Passwords are hashed with scrypt from Node, at a cost OWASP recommends (32 MiB per attempt). The cost is stored with each hash.
- The application role has **no rights** on `users`, `memberships` and `sessions`. It calls four functions that answer one question each.
- Every path under `/v1` needs a session unless it is on a list of three. The suite in `apps/api/test/isolation.test.ts` takes the operations from the OpenAPI document and tries each without a session, with a forged one, and as another tenant.
- Another tenant's identifier gets the same answer as one that does not exist.
- Writes accept JSON only, which a form on another site cannot send.

## Consequences

- One indexed lookup per request.
- **Sign-in attempts are not limited yet.** That comes with rate limits in milestone 5, and the API should not be exposed to the internet before then.
- Accounts are created by a script that runs as the owner. There is no sign-up, password reset or second factor.
- A user who belongs to several tenants is signed in to the first. Choosing one is not built.
