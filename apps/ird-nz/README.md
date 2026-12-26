# Inland Revenue

The plugin that holds the people of a tenant and will file about them with
Inland Revenue (ADR 0012). It serves the two calls about people of the filing
contract; it has no page yet and holds no IRD number. The files themselves are written by `libs/ird-nz`.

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

The database is `ird_nz`, owned by the role `ird_nz_migrator`. The role
`ird_nz_server` owns nothing. Both roles and the database are made by whoever
runs the server.

| Setting | Value |
|---|---|
| `IRD_NZ_DATABASE` | `postgres://ird_nz_server@host:5432/ird_nz` |
| `IRD_NZ_MIGRATOR_DATABASE` | the same as the owner, for `migrate` only |
| `…_PASSWORD_FILE` | a file holding the password of either |
| `IRD_NZ_INSECURE_DATABASE_CONNECTION` | `1` turns TLS off, for tests only |

## Users

This plugin has its own users, who sign in to its pages. Every user is an owner. A change to a user is recorded under the name given
with `--by`, at most 100 characters.

| Setting | Value |
|---|---|
| `IRD_NZ_SIGNIN_PROVIDERS` | the providers, such as `google`; `users add` refuses another when set |
| `IRD_NZ_LINK_CODE_MINUTES` | how long a one-time code lasts: 1 to 1440, 30 by default |

## Pages

`ird-nz serve` is a web server of its own, over TLS 1.3, separate from `listen`.
A user signs in at a provider and sees the people, the first 500 by name, each
with whether the IRD number is given, which today is none. The provider returns to
`/auth/callback`. The pages are rendered on the server and run no script.

| Setting | Value |
|---|---|
| `IRD_NZ_WEB_LISTEN` | address and port, such as `0.0.0.0:8443` |
| `IRD_NZ_WEB_CERT`, `IRD_NZ_WEB_KEY` | files with the certificate browsers see and its key |
| `IRD_NZ_WEB_ORIGIN` | the `https` origin of the pages, the same as `IRD_NZ_PAGE_ORIGIN` |
| `IRD_NZ_SIGNIN_<NAME>_ISSUER`, `_CLIENT_ID`, `_CLIENT_SECRET_FILE`, `_TENANTS`, `_LABEL` | each provider named in `IRD_NZ_SIGNIN_PROVIDERS` |

The limits and session times have the same names and defaults as
[accounting's](../../docs/operator/browser-interface.md), under `IRD_NZ_` in place of
`ACCOUNTING_`.

## Calls from other plugins

`listen` serves `magntre.filing.v1.FilingService` over TLS to callers with a
token of the core for the audience `ird-nz`. A client certificate, if one is
presented, must be signed by the callers' authority, and a token bound to a
certificate is accepted only with it. The copy of the contract is in
`proto/magntre/filing/v1`.

| Method | Scope |
|---|---|
| `RegisterPerson` | `filing.pay` |
| `GetPeople` | `filing.read` |

The methods about filings are not served yet, and answer `UNIMPLEMENTED`. The
page named in `page_url` is not served yet either, and until a number can be
given there, no person has a `number_ending` or a `revised_at`.

A refused request is `INVALID_ARGUMENT`, with the trailer `magntre-field`
naming the field and `magntre-refusal` the reason: `TOO_MANY_LINES` for more
than 1000 references, `BAD_REQUEST` for any other broken rule.

| Setting | Value |
|---|---|
| `IRD_NZ_LISTEN` | address and port, such as `0.0.0.0:8443` |
| `IRD_NZ_LISTEN_CERT`, `IRD_NZ_LISTEN_KEY` | files with this server's certificate and key |
| `IRD_NZ_LISTEN_CALLER_CA` | file with the authority that signs the callers' certificates |
| `IRD_NZ_CORE_ADDRESS`, `IRD_NZ_CORE_CA` | the core, and the file with its authority |
| `IRD_NZ_CORE_SECRET_FILE` | file with this plugin's secret at the core |
| `IRD_NZ_CORE_ISSUER` | the issuer named in tokens |
| `IRD_NZ_PAGE_ORIGIN` | the `https` origin of this plugin's pages |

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
