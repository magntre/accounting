# 0003. One server for an installation

Status: accepted, 2026-12-25, amended 2026-12-26

## Context

Accounting is of use only beside a core, a ledger and their databases. An
operator needs a way to run them together, and later to restore them together.

## Decision

- One PostgreSQL server holds every database of an installation, except
  payroll's, which has its own ([ADR 0008](0008-payroll-tenants.md)). Accounting
  saves an entry before it sends it, so a restore of the whole server to one
  point leaves the ledger with no entry that accounting does not know. Restoring
  one database alone would not.
- Three authorities: servers (the ledger and the database), callers, and the
  core. Their keys are needed only to issue certificates and are kept off the
  server.
- The database offers MLKEM1024 as its only key exchange group, and refuses
  connections without TLS. Every client of it must offer that group.
- The core and the ledger are built from commits pinned together, accounting
  from the operator's checkout. Third-party images are pinned by digest.
- Only accounting's HTTPS port is published.

## Consequences

One tenant cannot be restored alone from the database's backups. A plugin's own
export and restore is another way, to move one tenant's records to another
installation. It carries what the plugin saved, not the ledger's entries, and
nothing saved after the export was made. Accounting's is in
[ADR 0019](0019-restoring-books.md).

A client that does not offer MLKEM1024
cannot connect to the database, so tools for backups and administration work
through the local socket inside its container.
