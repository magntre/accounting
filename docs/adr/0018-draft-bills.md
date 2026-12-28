# 0018. Drafts of bills and sales invoices

Status: accepted, 2026-12-26, amended 2026-12-29

## Context

A bill is typed in, or starts from its paper, before anyone is sure of it. A
document is never edited, needs a supplier and a date, and counts in what is
owed.

## Decision

- A draft is a row of its own table, not a document. It posts nothing, makes no
  tax due and appears in no report.
- Any field may be missing. A field that is there is of its shape; whether the
  account, the tax code and the amounts hold together is checked on approval.
- A draft is changed from the revision that was read. The sender chooses its id,
  so a repeated request makes one draft.
- A draft that is not wanted is discarded: kept, hidden, not changed again.
- Files are attached to a draft as to a bank line. No draft needs a file, and no
  file needs a draft.
- Approving makes a document from the draft and posts it; the draft is then
  closed like a discarded one.
- A bill may have no number, as a shop receipt often has none: it is kept with an
  empty one, outside the rule that a supplier's number is used once, whether the
  draft was typed in or sent by another system. An invoice needs a number.
- An approved bill with no number may be given one later, once, by a person who
  may approve bills. Nothing else of the bill changes and nothing is booked. The
  history says who added it.
- A bill that looks like a cost already in the books is approved only with a
  note saying why it is not the same one. Without the note it is refused.

## Sales invoices

A sales invoice typed here starts as a draft in the same way.

- It is numbered when it is approved, in the transaction that books it, so a
  refused approval leaves no gap. A number another invoice has or had is passed over.
- A billing system never takes a typed invoice over, even when the customer,
  number and amount are the same: its invoice with that number is held.

## Consequences

The lines of a draft are kept as one value, so the database does not check them
one by one. They are checked when they become the lines of a document.
