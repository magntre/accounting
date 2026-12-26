# Rehearsing a real assistant

A scripted assistant connects to a throwaway copy of the whole server, as a real one would: over
HTTPS, with published Model Context Protocol client libraries, and with a person clicking in a
browser. Run it before a release. It is not part of CI.

```sh
tools/rehearsal/rehearse
```

It needs Docker, the Compose project name `magntre-rehearsal` (or `REHEARSAL_PROJECT`), the
directory `~/.<that name>` and the subnet `11.213.7.0/24` (or `REHEARSAL_SUBNET`) free. Its network
reaches nothing outside, and everything is removed afterwards. `KEEP=1` leaves it running to look
at; `tools/rehearsal/rehearse remove` then removes it. The subnet looks public on purpose: the
server refuses to fetch an assistant's document from a private address.

It covers discovery from the first refusal, signing in and setting up the authenticator, allowing
with and without "prepare", reports and bank lines, preparing a coding and confirming it, a refresh
token and a code used twice, two connections of one user, ending a connection, and an assistant
revoking its own token. It ends with `rehearsal: everything held` and a record of every request and
answer, which is where to look for what a stricter client might stumble over.

The libraries are `@modelcontextprotocol/client` (Apache-2.0, protocol 2026-07-28) and
`@modelcontextprotocol/sdk` (MIT, protocol 2025-11-25). They are used here only, so that the server
is tried by code that is not ours; neither is part of the application.
