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

## Consequences

- An installation needs an application registered at a provider.
- Running several server processes needs a shared key first.
