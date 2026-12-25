# 0015. Visitors' addresses in the log

Status: accepted, 2026-12-26

## Context

No personal or bank data goes into logs. Without an address an operator sees that
requests are refused or sign-ins fail, but not where they come from, and cannot
block a guesser or a flood.

## Decision

A visitor's internet address may be in the server's log in two cases only:
refused requests and sign-in attempts, whether they work or not.

- Refused means turned away for its host, origin or media type, for not being
  signed in or allowed, for being too many or too large, or closed as one
  connection too many.
- Ordinary requests carry no address, nor do requests that fail for what they
  ask, such as one that cannot be read or finds nothing.
- Behind a trusted proxy it is the visitor's address, not the proxy's. An IPv6
  address is logged as its /64.
- The log is the only place. How long an address stays is set by the size limit
  of the log files.

## Consequences

A refused request of a signed-in person has their address beside their user id.
Every other kind of personal data stays out of logs.
