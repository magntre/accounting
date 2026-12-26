# Payments

The plugin that holds the payees of a tenant and will write the file that pays
them (ADR 0012). It serves the two calls about payees of the payment contract;
it has no page yet and holds no bank account number.

## Operator commands

| Command | What it does |
|---|---|
| `migrate` | brings the database up to this release, as its owner |
| `check` | refuses a database or a role that could get round tenant isolation |
| `listen` | checks the same, then serves other plugins until stopped |
| `users add --tenant T --by NAME --provider P --name NAME` | adds a user and prints their one-time code |
| `users code --tenant T --by NAME --user ID` | a new code for a user who is not linked |
| `users unlink --tenant T --by NAME --user ID` | removes the link to the sign-in provider and signs the user out |
| `users disable --tenant T --by NAME --user ID` | ends the user's access for good |
| `users list --tenant T` | the users, how far each is linked, and their address at the provider |

The database is `payments`, owned by the role `payments_migrator`. The role
`payments_server` owns nothing. Both roles and the database are made by whoever
runs the server.

| Setting | Value |
|---|---|
| `PAYMENTS_DATABASE` | `postgres://payments_server@host:5432/payments` |
| `PAYMENTS_MIGRATOR_DATABASE` | the same as the owner, for `migrate` only |
| `…_PASSWORD_FILE` | a file holding the password of either |
| `PAYMENTS_INSECURE_DATABASE_CONNECTION` | `1` turns TLS off, for tests only |

## Users

This plugin has its own users, who sign in to its pages. Every user is an owner. A change to a user is recorded under the name given
with `--by`, at most 100 characters.

| Setting | Value |
|---|---|
| `PAYMENTS_SIGNIN_PROVIDERS` | the providers, such as `google`; `users add` refuses another when set |
| `PAYMENTS_LINK_CODE_MINUTES` | how long a one-time code lasts: 1 to 1440, 30 by default |

## Pages

`payments serve` is a web server of its own, over TLS 1.3, separate from `listen`.
A user signs in at a provider and sees the payees, the first 500 by name, each
with whether the bank account is given, which today is none. The provider returns to
`/auth/callback`. The pages are rendered on the server and run no script.

| Setting | Value |
|---|---|
| `PAYMENTS_WEB_LISTEN` | address and port, such as `0.0.0.0:8443` |
| `PAYMENTS_WEB_CERT`, `PAYMENTS_WEB_KEY` | files with the certificate browsers see and its key |
| `PAYMENTS_WEB_ORIGIN` | the `https` origin of the pages, the same as `PAYMENTS_PAGE_ORIGIN` |
| `PAYMENTS_SIGNIN_<NAME>_ISSUER`, `_CLIENT_ID`, `_CLIENT_SECRET_FILE`, `_TENANTS`, `_LABEL` | each provider named in `PAYMENTS_SIGNIN_PROVIDERS` |

The limits and session times have the same names and defaults as
[accounting's](../../docs/operator/browser-interface.md), under `PAYMENTS_` in place of
`ACCOUNTING_`.

## Calls from other plugins

`listen` serves `magntre.payment.v1.PaymentService` over TLS to callers with a
token of the core for the audience `payments`. A client certificate, if one is
presented, must be signed by the callers' authority, and a token bound to a
certificate is accepted only with it. The copy of the contract is in
`proto/magntre/payment/v1`.

| Method | Scope |
|---|---|
| `RegisterPayee` | `payment.prepare` |
| `GetPayees` | `payment.read` |

The methods about batches are not served yet, and answer `UNIMPLEMENTED`. The
page named in `page_url` is not served yet either, and until a number can be
given there, no payee has an `account_ending` or a `revised_at`.

A refused request is `INVALID_ARGUMENT`, with the trailer `magntre-field`
naming the field and `magntre-refusal` the reason: `TOO_MANY_LINES` for more
than 1000 references, `BAD_REQUEST` for any other broken rule. For a reference
in `payee_refs`, `magntre-line` is its place counted from 0.

| Setting | Value |
|---|---|
| `PAYMENTS_LISTEN` | address and port, such as `0.0.0.0:8443` |
| `PAYMENTS_LISTEN_CERT`, `PAYMENTS_LISTEN_KEY` | files with this server's certificate and key |
| `PAYMENTS_LISTEN_CALLER_CA` | file with the authority that signs the callers' certificates |
| `PAYMENTS_CORE_ADDRESS`, `PAYMENTS_CORE_CA` | the core, and the file with its authority |
| `PAYMENTS_CORE_SECRET_FILE` | file with this plugin's secret at the core |
| `PAYMENTS_CORE_ISSUER` | the issuer named in tokens |
| `PAYMENTS_PAGE_ORIGIN` | the `https` origin of this plugin's pages |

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
