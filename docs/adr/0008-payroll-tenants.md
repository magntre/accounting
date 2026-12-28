# 0008. Payroll's database, and setting up an employer

Status: accepted, 2026-12-25, amended 2026-12-28

## Context

Payroll shares no table with accounting and may move to its own repository.
ADR 0001 sets books up only after the core has minted a token for the tenant.
Payroll asks the core for nothing until it sends a journal.

## Decision

- Payroll has its own database, `payroll_nz`, with its own roles and migrations.
  ADR 0001 holds in it. Its installation keeps its own PostgreSQL server, also
  beside accounting, so that payroll works on its own and can move to its own
  repository (ADR 0003 covers core, ledger and accounting).
- Beside accounting, payroll and accounting use the same tenant id. One command,
  the sender, is the only payroll container on accounting's network. It holds a
  secret of its own at the core, with one grant: that tenant at `accounting`
  with `accounting.payroll`.
- It has one role more than ADR 0001's two: `payroll_nz_sender`, for the
  command that sends journals. It owns nothing, forced row-level security holds
  for it, and it reads run ids and dates, the kept totals and the answers, and
  no name, rate, hours or leave.
- `setup` takes the tenant from the operator and asks the core for no token.
- Before payroll sends anything to another plugin, it mints a token for the
  tenant and refuses when the core does not give one.
- Payroll stores no full IRD or bank account number: whether one was given and
  is valid, its last digits, and a reference to the plugin that holds it.

## Consequences

- The two databases are restored apart. After either is restored to an older
  point the books and the pay runs can disagree; back both up at the same time.
- An employer can be set up for a tenant the operator has not granted the
  plugin. Its rows stay in this database: nothing leaves it until the check
  above is built.
