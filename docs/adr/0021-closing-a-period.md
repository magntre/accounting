# 0021. Closing a finished period

Status: accepted, 2026-12-27

## Context

A period that is finished, such as one whose GST return is filed, should not
change by accident. The ledger can lock it, but its lock is never taken off.

## Decision

- Accounting closes its books through a date and can open them again. The close
  is accounting's own: it asks the ledger for nothing and needs no new scope.
- Only an owner closes or reopens, with a fresh authenticator code, never an
  assistant and never by itself. Every change is kept: who, when, and the date
  before and after.
- A close is refused while postings dated on or before the date are pending.
- The first open day is the day after the close or the ledger's lock, whichever
  is later. Booking treats both alike (ADR 0020).
- A pending posting dated in the close is never sent. It is refused as the ledger
  refuses one dated in its lock, so every way of booking and every payroll run
  meets the same rule.

## Consequences

The close does not protect against a broken or taken-over accounting server:
only the ledger's lock does.
