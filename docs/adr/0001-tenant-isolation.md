# 0001. Tenant isolation, and the tenant of an operator command

Status: accepted, 2026-12-25

## Context

One database holds the books of many tenants. A request from another plugin gets
its tenant from a verified token, and the browser interface from the signed-in
user's session. An operator running a command has neither.

## Decision

- Every table of books has `tenant_id` in each key and foreign key, and every
  statement names it.
- Every such table also has forced row-level security with one policy:
  `tenant_id` equals the transaction's `app.tenant_id`, which must be set.
- The application reaches those tables only through a transaction that sets the
  tenant first.
- Two database roles: one owns the schema and runs migrations, the other serves
  and owns nothing. Commands check the database before using it, and refuse a
  role that could get round the above.
- An operator command takes the tenant as an argument. This grants nothing: the
  core mints a token for that tenant only if the operator has granted the plugin
  that tenant, and the ledger accepts nothing without one. Books are set up only
  after such a token has been minted.

## Consequences

- A forgotten `tenant_id` in a statement returns nothing instead of another
  tenant's rows.
- Whoever can run a command with the database credentials can read any tenant's
  books in that database. Running commands is an operator's power, and no
  interface offers it to a user.
- A new table needs its policy, and its place in the check.
