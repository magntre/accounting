# 0016. Access for a user's AI assistant

Status: accepted, 2026-12-26

## Context

A user wants their AI assistant to read their books and to prepare work a person
then books. The assistant speaks the Model Context Protocol and signs in through
a browser window with OAuth.

## Decision

- Each plugin that offers this is its own authorization server, in a shared
  library beside its sign-in, on its own database. The core's tokens stay for
  calls between plugins. A ready-made, certified package does the protocol, once
  its proof with real requests has passed.
- Off until the operator turns it on, and for each user until they allow an
  assistant, on a screen that needs fresh proof of who they are. Only assistants
  from addresses the installation allows can ask. There are no personal tokens.
- A token is random, checked in the database on every call, and stored only as a
  digest. A connection ends after 90 days, or after 30 unused, and can be
  withdrawn at once. The tenant comes from the grant alone.
- A route is offered only by marking it beside its permission, and only under a
  permission on one closed list. The server does not start otherwise. A call runs
  the same controller method with the same permission check as the browser's.
- An assistant books nothing. What it prepares, a person confirms in the browser,
  through a route no token reaches.
- Bank and invoice texts reach an assistant only if the user allows that
  separately. They are marked as data.
- Assistants connect by ordinary HTTPS. No claim about CNSA 2.0 is made there.

## Consequences

What an assistant reads leaves the server, and the consent screen says so. Moving
the authorization server into the core later means users allow their assistants
again.
