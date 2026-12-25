# 0006. Lines from a bank feed

Status: accepted, 2026-12-25

## Context

A bank feed is a separate program that reads a bank and hands the lines to
accounting. Its pulls overlap, repeat and are cut off, and the same lines may
have been read from a file before.

## Decision

- One service, `magntre.bank.v1.BankService`, with one unary method,
  `ImportLines`. The tenant comes from the token.
- The operator binds a bank account to one feed, the token's `sub`, before it may
  write. Another feed is bound only after an unbind.
- A request holds every settled line of the dates `from_date` to `to_date`, at most 1,000.
  It is applied whole, under the bank account's row lock, or not at all.
- An amount is a whole number of minor units as text, within 64 bits, positive
  when money comes into the account, in the account's currency. The sender
  leaves out lines of zero.
- An `id` is 1 to 128 printable ASCII characters and comes once in a request. A
  description is at most 500 characters, none of them a control character.
- Dates are `YYYY-MM-DD`, each line's within `from_date` to `to_date`; `pulled_at` is an
  RFC 3339 time.
- An id belongs to the feed that sent it. A line is found by its `id`, then by
  its `previous_id`, which makes the new id a second one for the same line. So a
  repeat writes nothing, and the counts describe the call, not a batch.
- A new line with the date and amount of a line that a file or an earlier feed
  stored is kept as held, as many as there are such lines. Held lines do not
  count.
- `pulled_at` may not be older than the last one applied, nor more than 5
  minutes ahead. Unbinding forgets it.
- A refusal has a reason code, and names a line by its index and field, never by
  a value: the trailers `magntre-refusal`, `magntre-line`, counted from 0, and
  `magntre-field`.
- The scope is `accounting.bank_lines`. A request is at most 4 MiB, and a larger
  one is `RESOURCE_EXHAUSTED`.

## Consequences

Changed lines, lines that are gone, the decision on a held line, pending lines
and the balance are accepted by the contract and not yet kept.
