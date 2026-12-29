# Database, settings and backups

With the installation bundle there is nothing to create: `setup` makes the roles
and the database described here. Tried on the
bundle at commit `f30a9f84`, 2026-12-27: the roles, the refusals of a connection
string and of a changed or unknown migration, and a dump and restore of the
`accounting` database. No other certificate authority or rate setting was tried.

## Database

PostgreSQL 19. Create two login roles and a database owned by the first:

```sql
CREATE ROLE accounting_migrator LOGIN;
CREATE ROLE accounting_server LOGIN;
CREATE DATABASE accounting OWNER accounting_migrator;
```

The server role must have these names, no special attributes, no membership that
gives it any, and own nothing. `migrate` grants it what it needs.

## Settings

| Variable | Used by | Meaning |
|---|---|---|
| `ACCOUNTING_MIGRATOR_DATABASE` | `migrate` | `postgres://accounting_migrator@host:5432/accounting` |
| `ACCOUNTING_DATABASE` | every other command | `postgres://accounting_server@host:5432/accounting` |
| `ACCOUNTING_MIGRATOR_DATABASE_PASSWORD_FILE` | `migrate` | A file holding that role's password. |
| `ACCOUNTING_DATABASE_PASSWORD_FILE` | every other command | A file holding that role's password. |
| `ACCOUNTING_BANK_FILE_BYTES` | `bank import` | Largest statement file: 1048576 unless set. |
| `ACCOUNTING_RATE_MAX_CHANGE_PERCENT` | `rates`, `bank code`, `serve` | The largest move from the previous date a rate may make without `--confirm`: 10. `listen` and `held release` also refuse to start on a malformed value. |
| `ACCOUNTING_RATE_MAX_AGE_DAYS` | `rates list --date`, `bank code`, `serve` (coding a foreign line, approving a draft invoice in another currency, releasing a held invoice), `listen`, `held release` | How many days back a date without a rate may look: 4. |
| `ACCOUNTING_RATE_RANGES` | `rates`, `bank code`, `serve` | Plausible home value of one unit, such as `USD:1-3,EUR:1.2-3`, replacing the usual range of each currency named. `listen` and `held release` also refuse to start on a malformed value. |
| `ACCOUNTING_CORE_ADDRESS` | commands that call the ledger, and `serve` | `host:port` of the core's token service. |
| `ACCOUNTING_CORE_CA` | commands that call the ledger, and `serve` | A PEM file with the authority of the core's certificate. |
| `ACCOUNTING_CORE_SECRET_FILE` | commands that call the ledger, and `serve` | A file holding this plugin's secret. |
| `ACCOUNTING_LEDGER_ADDRESS` | commands that call the ledger, and `serve` | `host:port` of the ledger. |
| `ACCOUNTING_LEDGER_CA` | commands that call the ledger, and `serve` | A PEM file with the authority of the ledger's certificate. |
| `NODE_EXTRA_CA_CERTS` | all | The authority of the database's certificate, if it is not a public one. |
| `ACCOUNTING_INSECURE_DATABASE_CONNECTION` | all | `1` sends everything unprotected. Every command warns. For a test database only. |

A connection string names a role, a server and a database, and holds no password
and no option: the connection is TLS 1.3 with the MLKEM1024 key exchange, which
the database server must offer, with the certificate and the host name verified.
Commands other than `migrate` refuse to start while
`ACCOUNTING_MIGRATOR_DATABASE` is set.

## Migrations and backups

`migrate` applies each new file in its own transaction and records its checksum.
It refuses a database that has a migration this release does not have or one
whose file has changed, a new file numbered before an applied one, a second
`migrate` running at the same time, and a superuser or a role that bypasses
row-level security.

The migration that marks paid invoices and bills reads each of them once. Until it
ends, invoices, bills, their payments, bank matches and bookings can be neither
read nor written: about 25 seconds for 100,000 invoices and bills. Every
document, invoices and bills among them, waits the same way while the migration
that lets a bill have no number rebuilds an index of them: about 20 seconds for a
million documents.

Nothing that was sent to the ledger is removed from this database. Keep its
backups for as long as the ledger's go back.

Migrations only go forward. Back up the database before `migrate`; rolling a
release back means restoring that backup
([updating, and going back](updating.md)). Row-level security is forced on every
table, so take the backup and restore it as a superuser or a role with
`BYPASSRLS`, which neither of the two roles above has.

The books are in two databases, this one and the ledger's. Before backing up or
restoring, stop what writes to either: the web server, the delivery to the
ledger, the bank feed listener and the ledger, and run no other command. Back up
or restore both databases before starting any of them again, or the two may not
match. For the
installation bundle the commands are under
[Before you update](updating.md#before-you-update) and
[Migrations were applied](updating.md#migrations-were-applied).
