# Payments

The plugin that holds the payees of a tenant and will write the file that pays
them (ADR 0012). It has no server and no interface yet, and it holds no bank
account number.

## Operator commands

| Command | What it does |
|---|---|
| `migrate` | brings the database up to this release, as its owner |
| `check` | refuses a database or a role that could get round tenant isolation |

The database is `payments`, owned by the role `payments_migrator`. The role
`payments_server` owns nothing. Both roles and the database are made by whoever
runs the server.

| Setting | Value |
|---|---|
| `PAYMENTS_DATABASE` | `postgres://payments_server@host:5432/payments` |
| `PAYMENTS_MIGRATOR_DATABASE` | the same as the owner, for `migrate` only |
| `…_PASSWORD_FILE` | a file holding the password of either |
| `PAYMENTS_INSECURE_DATABASE_CONNECTION` | `1` turns TLS off, for tests only |

## Payees

A payee is the caller's own reference and the name it knows.

| | Rule |
|---|---|
| reference | 1 to 128 ASCII letters, digits and `- _ . : /`, compared byte for byte, never changed |
| name | 1 to 200 Unicode code points, not only spaces, no control character |
| lookup | 1 to 1,000 references at once; one that breaks the rule refuses them all |

Registering a known reference again changes at most the name; the last one
given holds. Each registration and change of name is recorded with the name and
who made it, and no payee is removed. A looked-up reference is `not-registered`,
or `not-given` when the payee has no account number, which today is all of them.
