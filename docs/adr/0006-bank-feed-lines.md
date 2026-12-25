# 0006. Lines from a bank feed

Status: accepted, 2026-12-25, amended 2026-12-26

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
- A new line with the amount of a line that a file stored, dated at most 3 days
  apart, is kept as held: a bank's export and its feed can date one payment a day
  or two apart, and it would then count twice. So is one with the amount of a
  coded line of this feed that is gone, as near, and one with the date and amount
  of a line an earlier feed stored. Each stored line holds back one new line, and
  a line of the same date before a near one. Held lines do not count.
- A file row with the amount of a line a feed stored, dated at most 3 days apart,
  is shown as a possible duplicate and is added only when chosen, one row for
  each such line, rows of the same date first. A held line counts here, as it may
  turn out to be a payment of its own; a line that is gone and not coded does not,
  as it may never have been paid. A file is compared with what a file said of a
  line, also after a feed gave it other values, and with those values as with a
  line of a feed. Lines of one source are compared by date and amount alone:
  equal payments days apart there are separate payments.
- A coded file line joined to a held line of another date keeps its posting date
  and is shown as changed at the bank, as any coded line with new values is.
- A person decides a held line. "Different" makes it a line like any other.
  "Same" names one line it may be: its ids move to that line, which keeps its
  coding, loses a gone mark and gets the feed's values as a new version. The
  held line is marked removed and says which line it was the same as. The
  decision is recorded, and is not undone.
- Other values under a known id add a version of the line, never edit it. Where
  two ids of one line come in a request, the first in date and id order decides.
- A line of the feed dated inside the range with none of its ids in the request
  is marked gone, not removed. A gone line that is not coded is not coded
  later, and a coded one keeps its posting. An id that returns clears the mark.
  A file row like a gone line is still shown as a possible duplicate.
- A pending set, when the request has one, replaces the account's. It is shown
  only, counts in nothing and is not a booked fact. At most 500.
- Of the balances sent, the one with the latest `as_of` is kept, the later
  request's when equal. `as_of` is not more than 5 minutes ahead. Unbinding
  removes the balance and the pending lines.
- `pulled_at` may not be older than the last one applied, nor more than 5
  minutes ahead. Unbinding forgets it.
- A refusal has a reason code, and names a line by its index and field, never by
  a value: the trailers `magntre-refusal`, `magntre-line`, counted from 0, and
  `magntre-field`.
- The scope is `accounting.bank_lines`. A request is at most 4 MiB, and a larger
  one is `RESOURCE_EXHAUSTED`.

## Consequences

A gone line that is not coded and returns is a line again, also beside one that
came under a new id meanwhile. A coded one is then booked twice if its new id,
more than three days away, was coded too. A day of more than 1,000 lines cannot
be sent: a part of it would mark the rest gone.

An upload of a file with a line that a feed's id now names is not removed.
The balance at the bank is shown, and not yet compared with the books.
