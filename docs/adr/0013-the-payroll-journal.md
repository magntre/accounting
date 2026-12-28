# 0013. The payroll journal

Status: accepted, 2026-12-26, amended 2026-12-29

## Context

A payroll system hands over the totals of each pay run it approved, to be booked.
The contract is `magntre.payroll.v1`, whose page is `docs/plugins/payroll.md` in
`magntre/contract-accounting`. It settles what is sent, the answers, how a run is
replaced and which days a correction is booked on when a period was locked.

## Decision

- Accounting implements the contract from a pinned copy, on the listener that
  serves bank feeds, under the scope `accounting.payroll`. The request rules,
  refusals, repeats and answers are the contract's page; this record says how they
  are met.
- A tenant's owner sets the account of each role in the browser, or an operator on
  the command line. Several roles may share one. None is a bank account or an
  account with a role of its own. A setting is added, never changed, and counts
  from then on.
- A run is saved as sent and never edited: its id, the hash of its content, its
  day, its pay period when sent, its currency, what it replaces and its lines. The
  period is not in the hash: it only names the run, and a repeat changes nothing
  held. The database takes an id once for a tenant, which comes from the token.
  Its state is read from its postings.
- A run is queued for the ledger only when every role of it has an account. Until
  then nothing of it is queued, a reversal included, and it answers `HELD`. It is
  queued when it is sent again.
- A correction queues the reversal and the new entry in one transaction. The new
  entry is not sent before the reversal is booked.
- A pay run's posting is not reversed by hand: the payroll system corrects it.
- A replaced posting that was not sent yet is not sent while its replacement
  stands. A posting records that it was first sent before it is sent. While a
  replaced one was sent and is not answered, its replacement is saved and queued
  only when the answer is known.
- A posting the ledger refuses as locked stays on record, and the ledger leaves
  its key unused. A run that replaces nothing waits for a person, who books it on
  the first open day, its pay date kept as the true date; the pay was made, so it
  is never refused for good and cannot be marked as dealt with. Only a correction
  or reversal of what is booked is queued on that day by itself.
- Before the reversal of a correction is sent, the locked day is read from the
  ledger. A correction dated in the lock, of a run not booked or dated outside it,
  is kept for a person, and booking it queues the reversal first.
- A correction of a run that waits settles that run as replaced: only the
  correction is offered for booking.
- A posting refused for another reason stays on record as not posted, as in ADR
  0009, and what was to follow it is not sent.
- A command lists the runs that are held or not booked yet.
- No amount of a run is logged.

## Consequences

A caller that stops sending leaves a held or waiting run where it is: nothing
books it by itself. A reader of the books can see a reversal for a while before
the new entry.
