# 0002. Posting to the ledger through an outbox

Status: accepted, 2026-12-25

## Context

The books are in this plugin's database and the journal is in the ledger. No
transaction spans both, and a call to the ledger may be cut off before its answer
arrives.

## Decision

- An entry and its lines are saved here, as `pending`, before anything is sent.
- Its key and content never change, so every send is the same request and the
  ledger answers a repeat with the same entry.
- The answer settles the entry once. An answer that settles nothing leaves it
  `pending`.
- What was sent is kept, with its key and content.

## Consequences

An interrupted delivery is finished by sending again. A database restored from a
backup is compared with the ledger, not rewritten from it: a key that holds other
content there is reported and never replaced by a new one.
