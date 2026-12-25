# 0003. Finding the tenant of a session, identity or code

Status: accepted, 2026-12-25

## Context

A browser shows a session cookie, a sign-in provider an identity, a new user a
one-time code. Each must be found before the tenant is known, and the tenant
policy of [0001](0001-tenant-isolation.md) shows nothing without a tenant.

## Decision

- `sessions`, `identities` and `link_codes` keep `tenant_id` and forced
  row-level security, with two policies.
- The tenant policy shows and writes the rows of `app.tenant_id`. On these three
  tables an unset tenant matches nothing instead of raising an error, so that the
  second policy can be asked.
- The lookup policy is for `SELECT` only. It shows the row whose key equals the
  transaction's `app.lookup`: the hash of a session token or of a code, or the
  issuer and subject of an identity. A used code and a removed link are not
  shown.
- Both settings are set for one transaction only, and an empty one counts as
  unset. A lookup sets no tenant.
- Every write sets the tenant, found by the lookup.
- `check` expects exactly these policies.

## Consequences

- Whoever knows a key learns that one row. Keys come from a secret the browser
  holds or from a signed token.
- A new way to find a tenant needs its own policy, and its place in the check.

## Alternatives

- No row-level security on these tables: one mistaken statement could list them
  all.
- `SECURITY DEFINER` functions: the owner is under forced row-level security too.
- The tenant id in the cookie: it does not find an identity or a code.
