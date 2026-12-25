# 0012. Paying and filing are plugins of their own

Status: accepted, 2026-12-26

## Context

ADR 0008 keeps full IRD and bank account numbers out of payroll: it holds a
reference to the plugin that has them. Writing the file that pays people and
filing with Inland Revenue need those numbers, and accounting needs both too.

## Decision

- Payments and Inland Revenue are plugins, each with its own database, roles
  and migrations, and ADR 0001 holds in both. `apps/payments` starts the first;
  the second has its file writers in `libs/ird-nz` and no app yet.
- Both live in this repository for now. Each imports only the shared
  libraries, and nothing imports it.
- Only these two will hold full numbers. How they are sealed at rest is not
  decided, so neither stores one yet.

## Consequences

- Other plugins ask under a contract and name a payee by their own reference.
- A plugin can move to a repository of its own without a rewrite.
