# 6. Isolate tenants in the database, and test as the real role

Date: 2026-12-28. Status: accepted.

## Context

One forgotten `WHERE tenant_id = ...` would show one forwarder's customers to another. PostgreSQL row-level security adds that condition to every query, but it is easy to have it and not be protected: policies do not apply to a table's owner unless they are forced, and never to a superuser or a role with `BYPASSRLS`. A test suite connected as such a role proves nothing.

## Options considered

1. **Filters in application code.** One omission is a leak, and nothing reports it.
2. **A database per tenant.** The strongest boundary, and right for few, large tenants or ones that require separate keys, backups or regions. Here there may be many small tenants on a free plan, and each migration would run once per tenant.
3. **Row-level security in one database.**

## Decision

Option 3, with these parts:

- **Two roles.** `plimsoll_owner` migrates and loads factors. `plimsoll_app` serves requests, owns nothing and can only insert into the ledger. Neither is a superuser or has `BYPASSRLS`.
- **Forced policies** on every table with tenant data, so the owner is bound as well.
- **The tenant is set per transaction** and ends with it, so a pooled connection cannot carry it into another request. With no tenant set, the policies match no row.
- **Every key and foreign key starts with `tenant_id`.** Foreign key checks do not apply row security, so without this a row could point at another tenant's row.
- **`assertIsolatedRole`** makes a server refuse to run under a role that could step around the policies.

The tests connect as `plimsoll_app`. A catalogue test fails when a new table is not isolated, unless it is listed as shared.

## Consequences

- This guards against mistakes in queries, not against someone who can run any SQL as the application role: they could set another tenant themselves. Parameterised queries remain necessary.
- Two functions run with the owner's rights, because the application may not lock or change the ledger's head: `assign_publication` and `ledger_seq_at`. They have a fixed search path and are still bound by the forced policies.
- Factor sets are shared by all tenants and are readable by all. Factors supplied by a tenant are not supported yet.
