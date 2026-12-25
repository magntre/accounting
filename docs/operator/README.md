# Operating Magntre Accounting

The app is at an early stage: it prepares its database and checks it. The image
is built with `docker build -f apps/accounting/Dockerfile .` and takes a command
as its argument.

| Command | What it does |
|---|---|
| `migrate` | Brings the schema up to date, then stops. |
| `check` | Checks the database the server would use, and changes nothing. |

Exit codes: `0` done, `1` failed, `2` input or settings refused, `3` the check
refused the database.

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
| `NODE_EXTRA_CA_CERTS` | all | The authority of the database's certificate, if it is not a public one. |
| `ACCOUNTING_INSECURE_DATABASE_CONNECTION` | all | `1` sends everything unprotected. Every command warns. For a test database only. |

A connection string names a role, a server and a database, and holds no password
and no option: the connection is TLS 1.3, with the certificate and the host name
verified. Commands other than `migrate` refuse to start while
`ACCOUNTING_MIGRATOR_DATABASE` is set.

## Migrations and backups

`migrate` applies each new file in its own transaction and records its checksum.
It refuses a database that has a migration this release does not have or one
whose file has changed, a new file numbered before an applied one, a second
`migrate` running at the same time, and a superuser or a role that bypasses
row-level security.

Migrations only go forward. Back up the database before `migrate`; rolling a
release back means restoring that backup. Row-level security is forced on every
table, so take the backup and restore it as a superuser or a role with
`BYPASSRLS`, which neither of the two roles above has.
