# 0005. Sign-in with OpenID Connect

Status: accepted, 2026-12-25

## Context

The interface needs to know who is using it, without keeping passwords.

## Decision

- People sign in at an OpenID Connect provider the operator configures, always
  by the authorization code with PKCE, state and nonce. `openid-client` does the
  protocol.
- The server checks the ID token's signature. It knows a person by issuer and
  subject, never by email.
- A one-time code from the operator links that account to a user.
- A sign-in under way is kept in a cookie sealed with a key made at start, so a
  restart ends it. One server process runs ([0003](0003-one-server-installation.md)).

## Confirming a change

A plugin may require that a change, such as a new bank account, is confirmed
before it takes effect. The plugin decides which changes, and applies them;
`libs/signin` answers who confirmed, how and when, and records it.

- Another linked user of the tenant confirms, never the one who asked. While
  there is such a user, the two ways below are refused.
- Otherwise the same person signs in again at the provider. The server sends
  `prompt=login` and accepts the answer only for the linked account of that
  session, with an `auth_time` no older than the request, allowing 60 seconds
  between clocks. An answer without `auth_time` confirms nothing. Whether a real
  provider renews `auth_time` on `prompt=login` has not been tried.
- Or a command on the server prints a code for that one change and user, good
  once, for 10 minutes and five tries. Only its digest is kept.

A provider that gives a self-hosted application no `auth_time`, as Google does,
cannot prove a fresh sign-in, and signing out and in again proves nothing more.
Passkeys were left out for now.

## A code from an authenticator app

Decided 2026-12-26, built in steps: storing and checking the codes first, then
the routes, then the screens. Until those are in, "Confirming a change" above holds.

A refused code answers `refused` with a detail code of `AuthenticatorRefusal` in
`libs/api`; `code_wait` carries the time the wait ends. Replacing an app signs
the user out everywhere, the session that confirmed it too.

A code is needed to unlock journals by hand for 15 minutes, to confirm a changed
bank account and to allow an AI assistant one act. `libs/signin` checks it, and
each plugin keeps its own secrets in its own database. Commands on the server
need none.

- Codes follow RFC 6238: 6 digits, 30 seconds, SHA-1, one step early or late. A
  step is accepted once, so two acts within 30 seconds need two codes.
- Enrolling takes proof from outside the session: for 15 minutes the session made
  by the link code, later a one-time code an operator command prints, good for
  10 minutes and five tries. A new secret counts after one correct code from it,
  given within 10 minutes and five tries. Replacing one ends every session of
  the user. There are no recovery codes.
- Five wrong codes in one session end it. The app is never switched off: after
  the 5th wrong code in a row a user waits 1 minute, then 5, then 15, then 60.
  A try during a wait is not checked, not counted and not recorded.
- Someone signed in as the user who never stops guessing has about 2.6 % a year
  of one hit, about 7 % when the user's own five codes a day keep resetting the
  count.
- Refused codes are recorded and shown to the user.
- Unlinking or disabling a user deletes the secret.
- The secret is sealed with AES-256-GCM, bound to tenant, user and key name. The
  key is a file kept outside the database and its backups, one per plugin. The
  first key in it seals and every key opens. A lost key means everyone enrols
  again.
- Once built, this replaces the fresh sign-in and the operator's code for one
  change: another linked user confirms with their own code, and otherwise the
  same person does.

## Consequences

- An installation needs an application registered at a provider.
- Running several server processes needs a shared key first.
- A backup that includes the key file gives the authenticator secrets away.
