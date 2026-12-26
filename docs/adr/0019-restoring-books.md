# 0019. Restoring books from an export

Status: accepted, 2026-12-26

## Context

A books export holds every row of one tenant. Two rules refuse a posting line or
a tax due unless its posting was made, still pending, in the same transaction.
Booked rows from an archive can never pass them.

## Decision

- A restore goes only into a tenant without any records, in one transaction.
- It connects as the schema's owner and turns those two rules off inside that
  transaction only. The server's role gains nothing and the rules get no switch.
- Before the commit a query checks that each line has its posting and balances,
  and that both rules are on again.
- A sign-in already linked on the server is restored unlinked. The other
  tenant's rows are not touched.

## Consequences

From the loading of the lines to the commit, other tenants' bookings are refused
once the server's two-second lock wait runs out, so restore when nobody is
booking. The owner's connection setting is given to the restore command and never
to the server. [ADR 0003](0003-one-server-installation.md) holds for database
backups; an export is the way to restore one tenant alone.
