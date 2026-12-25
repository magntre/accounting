# Operating Magntre Accounting

The app is at an early stage: it prepares its database, sets up a tenant's books
and imports a chart of accounts. The image is built with
`docker build -f apps/accounting/Dockerfile .` and takes a command as its
argument.

| Command | What it does |
|---|---|
| `migrate` | Brings the schema up to date, then stops. |
| `check` | Checks the database the server would use, and changes nothing. |
| `setup --tenant T --country NZ --currency NZD --time-zone Pacific/Auckland` | Creates the tenant's ledger and books, with the account `OPENING` for opening balances. |
| `accounts import --tenant T` | Reads a chart of accounts from standard input. |

`setup` and `accounts import` run the checks of `check` first, and accept `--by
NAME`, which is not recorded yet. New Zealand and NZD are the only country and
home currency so far. Running `setup` again with the same values does nothing;
with others it is refused. The time zone is an IANA name, such as
`Pacific/Auckland`. A `setup` that failed, for example because the core or the
ledger could not be reached, can be run again: the ledger gives the same ledger
for the same tenant.

Exit codes: `0` done, `1` failed, `2` input or settings refused, `3` the check
refused the database.

## Chart of accounts

```sh
docker run --rm -i <settings> accounting accounts import --tenant <tenant> < chart.csv
```

A CSV file in UTF-8 of at most 500 rows and 256 KiB, with lines ending in LF or
CRLF and the header `code,name,type`. A mistake names its row, counted from the
header as row 1. A code is 1 to 20 ASCII letters, digits, points or hyphens, compared exactly; a name up
to 100 characters without tabs or other control characters; a type `asset`, `liability`, `equity`, `income` or `expense`.
A new code is added, a known one takes the new name, and accounts not in the file
stay. An account keeps its type: a row with another is a mistake. A file with any mistake changes nothing, and the
first 20 mistakes are listed.

## Core and ledger

The tenant is the one you name. The core must grant this plugin `ledger.ledgers`
for it, or `setup` fails: see the
[tenant decision](../adr/0001-tenant-isolation.md).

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
| `ACCOUNTING_CORE_ADDRESS` | `setup` | `host:port` of the core's token service. |
| `ACCOUNTING_CORE_CA` | `setup` | A PEM file with the authority of the core's certificate. |
| `ACCOUNTING_CORE_SECRET_FILE` | `setup` | A file holding this plugin's secret. |
| `ACCOUNTING_LEDGER_ADDRESS` | `setup` | `host:port` of the ledger. |
| `ACCOUNTING_LEDGER_CA` | `setup` | A PEM file with the authority of the ledger's certificate. |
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
