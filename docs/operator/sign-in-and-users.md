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

A user belongs to one tenant, whose books must be set up first. Every user can
do everything in those books: there are no other roles yet. The commands run as
under [Books](../../deploy/README.md#books), with the same `books`:

```sh
tenant=$(cat "$MAGNTRE_HOME/tenant")
books users add --tenant "$tenant" --provider google --name "Sample Person"
books users list --tenant "$tenant"
```

`--provider` is the short name of the sign-in provider the user will use. `add`
prints the user id and a one-time code:

```
user: <user id>
code: XXXX-XXXX-XXXX-XXXX (works once, until <time>)
```

The time is in UTC. Give the code to the user by a way only they can read. They
type it with their [first sign-in](../guide/signing-in.md), which links their
account at the provider to the user. A code lasts
`ACCOUNTING_LINK_CODE_MINUTES`, 30 unless set in `web.env`, at most 1440.

A user has one code at a time and only its hash is stored. If it is lost or has
run out, or you did not see the output of `add`, make another:

```sh
books users code --tenant "$tenant" --user <user id>
```

`list` prints a line for each user: the id, `linked`, `unlinked` or `disabled`,
the provider, the email the provider gave or `-`, and the name. In restored
books the provider is `-` for a user who never signed in before the export.

### Removing access

```sh
books users unlink --tenant "$tenant" --user <user id>
books users disable --tenant "$tenant" --user <user id>
```

Both sign the user out and end their
[assistant connections](browser-interface.md#ai-assistants). Both also remove
their authenticator app.

- `unlink` takes away the link to the account at the provider. `users code`
  then lets the user link again, with that account or another.
- `disable` shuts the user out for good: nothing turns them on again. Their
  account at the provider stays tied to the disabled user. To add that account
  as a new user, `unlink` the disabled one first.

### Set-up codes for the authenticator

A user sets up an [authenticator app](../guide/authenticator.md) under Your
account. Unless they have just signed in with a one-time code, it asks for a
set-up code from you:

```sh
books users authenticator --tenant "$tenant" --user <user id>
```

The user must be linked and not disabled. The code lasts 10 minutes.

Tried on commit `f874cc0f`, 2026-12-27, with the demo's test provider. No
sign-in at Google or Microsoft has been tried.
