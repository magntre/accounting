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

## Consequences

- An installation needs an application registered at a provider.
- Running several server processes needs a shared key first.
