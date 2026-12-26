# Sign-in and users

## Sign-in

People sign in at an OpenID Connect provider. `ACCOUNTING_SIGNIN_PROVIDERS`
names the providers, such as `google,microsoft`, and each name has its own
settings, here for `google` (a `-` in a name is `_` in its settings):

| Setting | Value |
|---|---|
| `ACCOUNTING_SIGNIN_GOOGLE_LABEL` | What the sign-in page calls the provider, at most 40 characters: its name unless set. |
| `ACCOUNTING_SIGNIN_GOOGLE_ISSUER` | The provider's https issuer address. |
| `ACCOUNTING_SIGNIN_GOOGLE_CLIENT_ID`, `..._CLIENT_SECRET_FILE` | What the provider gave when the server was registered there, the secret as a file. |
| `ACCOUNTING_SIGNIN_GOOGLE_TENANTS` | Only for a provider whose tokens name the user's directory (`tid`): the directory ids allowed, separated by commas. |

At each [provider](sign-in-providers.md), register a confidential web application with the redirect
address that `serve` prints at start, `<origin>/auth/callback`, and the scopes
`openid email`. An issuer for several directories has `{tenantid}` in the
address it publishes; then every token must carry a directory id and be signed
by a key of that directory. `serve` reaches a provider over https when it is
first used, waits 5 seconds, and after a failure to discover it does not try
again for 30. A sign-in that fails ends on `/signin?error=` with `signin_failed`
(start again), `provider_unavailable` or `unavailable` (try again shortly),
`not_linked`, `link_refused` or `user_disabled`. A new code does not help an
account that is already linked, which also gets `link_refused`: sign in without a
code, or sign in with another account.

## Users

A user belongs to one tenant, whose books must be set up. `--provider` is the
short name of the sign-in provider the user will use, such as `google`. The code
`users add` prints links the user's account at that provider to the user, at
the first sign-in that carries it. A code works once, a user has
one at a time, and only its hash is stored, so a lost code is replaced with
`users code`; do the same when `users add` ran but you did not see its output,
with the user id from `users list`, which prints the id, the state, the
provider, the email the provider gave or `-`, and the name. A code lasts `ACCOUNTING_LINK_CODE_MINUTES`, 30 unless set, at most
1440. Give it to the user by a way only they can read.
