# Inland Revenue

The plugin that holds the people of a tenant and will file about them with
Inland Revenue (ADR 0012). It has no server and no interface yet, and it holds
no IRD number. The files themselves are written by `libs/ird-nz`.

## Operator commands

| Command | What it does |
|---|---|
| `migrate` | brings the database up to this release, as its owner |
| `check` | refuses a database or a role that could get round tenant isolation |

The database is `ird_nz`, owned by the role `ird_nz_migrator`. The role
`ird_nz_server` owns nothing. Both roles and the database are made by whoever
runs the server.

| Setting | Value |
|---|---|
| `IRD_NZ_DATABASE` | `postgres://ird_nz_server@host:5432/ird_nz` |
| `IRD_NZ_MIGRATOR_DATABASE` | the same as the owner, for `migrate` only |
| `…_PASSWORD_FILE` | a file holding the password of either |
| `IRD_NZ_INSECURE_DATABASE_CONNECTION` | `1` turns TLS off, for tests only |

## People

A person is the caller's own reference and the name it knows.

| | Rule |
|---|---|
| reference | 1 to 128 ASCII letters, digits and `- _ . : /`, compared byte for byte, never changed |
| name | 1 to 255 Unicode code points; no control character, line or paragraph separator or control of the direction of text |
| lookup | 1 to 1,000 references at once; one that breaks the rule refuses them all |

Registering a known reference again changes at most the name; the last one
given holds. Each registration and change of name is recorded with the name and
who made it, and no person is removed. A looked-up reference is
`not-registered`, or `not-given` when the person has no number, which today is
all of them.
