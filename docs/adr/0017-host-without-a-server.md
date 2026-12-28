# 17. Host the API as a function, and let requests wake the queue

Date: 2026-12-28. Status: accepted. **Not deployed:** nothing here has run against a real account.

## Context

The project has to run on free plans. On 2026-12-28 these allowed:

- Neon: 100 compute hours per project and month, and a database that sleeps after 5 idle minutes. A worker that polls keeps it awake all month, which is about 180 compute hours at the smallest size.
- Vercel: functions of up to 300 seconds, requests of up to 4.5 MB, scheduled calls once a day, and no process that stays running.

The API so far is a process with workers that poll every second.

## Options considered

1. **A small server** that runs the process as it is. The simplest code, but free ones sleep as well, and its workers would still keep the database awake.
2. **A queue service** that calls the API. It solves delayed retries, but a job would no longer be created in the transaction of its change ([ADR 9](0009-queue-jobs-in-postgresql.md)), and it is one more account.
3. **Let every request look for work** after its answer is sent, with the same queue and handlers.

For the roles in the database:

1. **Terraform's `neon_role`.** Neon makes every role from its console and API a member of `neon_superuser`, which has `BYPASSRLS`. Row-level security would be skipped without any error, and tenants would see each other's data.
2. **SQL**, run once by the administrator.

## Decision

**Option 3 for the queue.** `apps/api/src/wake.ts` runs the workers after an answer until the queue is empty or 240 seconds have passed. Then an unfinished job goes back with its progress, and the next request continues it. A page that shows a running import asks again every few seconds, so it drives the work it is waiting for. The API as a process stays as it was.

One detail is easy to get wrong. A job can arrive after a worker has found nothing but before the round ends. A call during a round therefore makes it look once more.

**SQL for the roles.** `database.ts setup` creates them with `NOBYPASSRLS`. The API checks its own role before it serves anybody. A test plays a server whose administrator has Neon's attributes.

**Terraform for everything else**, in `infra/terraform`:

- Previews have a Neon project of their own. Branches of production would be simpler, but a branch copies the data and the passwords.
- Our secrets are write-only values of ephemeral variables, so they are in neither plan nor state. The state still holds the password of Neon's default role, so it is a secret itself.
- Sign-in is limited per network address at Vercel's edge, the only place that sees the address.

**A release script** migrates, then releases the API, then the web app, and stops at the first failure. Vercel's own Git integration would release both apps at once, before the migration.

## Consequences

- A webhook retry comes when it is due *and* a request arrives. The daily call is the last resort, so a retry can be up to a day late.
- A recalculation longer than 240 seconds needs another request to continue.
- The queue is asked after every request: two short queries more.
- Imports are limited to 4 MB when hosted, against 200 MB for the process.
- The old version runs with the new schema for a minute or two, so a migration must not remove what that version uses. Nothing checks this.
- Neon's Terraform provider is a beta.
