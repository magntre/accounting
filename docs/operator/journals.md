# Journals

The commands use `books` and `$MAGNTRE_HOME` as set up under
[Books](../../deploy/README.md#books) for the installation bundle. `<tenant>` is
the id in `$MAGNTRE_HOME/tenant`. Tried on commit `c628faf2`, 2026-12-28: a
journal shown, booked and undone; no locked period.

A journal is an entry made by hand, for year-end entries and residues. It is in
the home currency, is dated after the opening entry if there is one, its debits
equal its credits, and each of 2 to 50 lines names an account by `code`. Bank
accounts, the opening balances account and accounts that move only with
documents are refused. A line may name an account with the role `tax` or
`gateway_clearing`.

A line may carry a GST code in `tax`, with `reason` where the code asks for one,
when the business is registered on the journal date. The codes are those of
`tax show`, as for a bank line, and `input_adjustment`, which works differently
and is described below. With a code of `tax show` the line's amount includes
GST: the tax is booked on the account with the role `tax` and the rest on the
line's account. A sale code on a debit, or a purchase code on a credit, takes
tax back. A line with a purchase code and tax says `supplyInfo`, `held` or
`not_held`; tax marked `not_held` is not claimed, and to claim it later the
journal is undone and booked again under a new id: the old id still names the
journal that was undone. The tax is in the GST return of the journal date, on
either basis, in the boxes of its code and not in box 9, and undoing the journal
takes it out again. An account
with the role `tax` or `gateway_clearing` takes only the code `outside`, and the
one with the role `tax` also `input_adjustment`. A line without a code is in no
GST return.

A typed box 9 adjustment, for GST to give back that no document brings, such as
the non-deductible part of entertainment, needs registration on the journal date.
It is a line on the account with the role
`tax` with `"side": "credit"` and `"tax": "input_adjustment"`. The amount is the
GST itself, not a price that includes it. The other lines say what it is charged
to, and the journal's `reason` is shown beside it in the return. It takes no
`reason` or `supplyInfo` on the line.

How GST on a journal is treated is to be confirmed by Inland Revenue.

```sh
books journal book --tenant <tenant> < journal.json
books journal book --tenant <tenant> --book --by NAME < journal.json
```

The first shows the journal and writes nothing. The file is JSON:

```json
{
  "id": "1b4e28ba-2fa1-4d2b-883f-0016d3cca427",
  "date": "2026-03-31",
  "reason": "Year end accrual",
  "lines": [
    { "account": "400", "side": "debit", "amount": "115.00", "tax": "standard_purchase", "supplyInfo": "held" },
    { "account": "820", "side": "credit", "amount": "115.00" }
  ]
}
```

`id` is a new UUID, `date` is in the books' time zone and `reason` is 1 to 200
characters on one line. An `amount` is a positive number as text, with at most
the currency's decimals. Who wrote a journal, when and why are kept with it.

A journal is booked as `acc:journal/{id}` and sent at once; what the ledger did
not take stays `pending` for `outbox deliver`. An `id` names one journal for
good: the same content, its lines in the same order, books nothing more, so a
command that did not finish can be run again; other content is refused. One the ledger refused is booked anew
under a new `id`. A booked journal is undone with
`reverse --posting acc:journal/{id}`, which books the opposite entry on the same
date, or on the first open day when that date is locked.

When the ledger already holds another entry under the key of a reversal, that
reversal is `conflicted` and the books did not take it. Asking again to undo the
same entry, by `reverse` or from any page or route, is refused with `conflicted`
and books nothing, however often it is asked. No command settles it: the books
have to be compared.

## In a locked period

A period [closed in accounting](routes-sales-purchases-and-reports.md#closing-the-books)
counts as locked here, and where both apply the later day decides.

The ledger refuses an entry dated in a period it has locked. A journal, an undo,
a coded bank line or a conversion dated there is booked on the first open day,
the day after the lock, only when that day is named:

```sh
books journal book --tenant <tenant> --book --book-on 2026-04-01 < journal.json
books reverse --tenant <tenant> --posting <key> --book --book-on 2026-04-01
```

Without `--book-on` the command refuses and says which day that is, and any other
day is refused. `bank undo`, `bank code` and `bank convert` take it too. When the ledger does not answer, a command without
`--book-on` says so and queues the entry as before, and the ledger refuses it if it
is locked.

A journal booked this way keeps the date written on it: the list shows that date
and its GST follows it. Reports up to the day before the first open day do not
change. When the two dates are in different financial years, the command says
which year income and expense count in. An undo is booked on the day the entry
it reverses was booked on while that day is open, so without `--book-on`,
otherwise on the first open day. Its GST keeps the same date as the entry it takes
out. Running a command again for what is already booked books nothing more, even
when the lock has moved since.

A bank line booked late, and what it pays on a bill or an invoice, keeps the
line's date for GST and for the foreign rate. Foreign money it takes from an
account is valued as the account holds it on the booked day, so reports of the
locked period do not change. A conversion is one entry dated the later of its two
lines, and moves only when that day is locked.

In the browser, `GET /api/journals` lists them for who may read the books,
newest date first, 100 to a page; `before` takes the `next` of the page before.
Each has the `state` that `outbox list` shows, `refusal` with the ledger's
reason, `undo` with the state of its reversal or null, and `undoRefusal`: the
ledger's reason for refusing the last reversal, empty if it gave none. It is null
when no reversal was refused, or once another is pending or booked.

`POST /api/journals` books one, sent as the same JSON with the same rule for its
`id`, and `POST
/api/journals/{id}/undo` undoes a booked one. Both need the session unlocked
with an authenticator code, and are refused with `locked` until then. `POST
/api/journals` with `replaces`, the `id` of a refused journal, also takes that
one off the refused bookings. It is refused with `dealt_already` when that one
was booked again or marked as dealt with, or is no refused journal of these
books, and with `journal_exists` when the new `id` was saved before without
taking it off. With
`dryRun=true` neither writes anything. The first answers the date and the tax of
each line that has a GST code, the line counted from 1 as `row`. The tax is
positive for a sale code on a credit and a purchase code on a debit, and
negative where it takes tax back.

For a date [in a locked period](#in-a-locked-period) both take `bookOn`, the
first open day. Without it a write is refused with `period_locked`, and the
`value` of the refusal is that day. A dry run needs no `bookOn`: it answers for
that day, in `moved`: `bookedOn`; `years` when the entry counts in another
financial year, with the year end it `counts` in and the one it does `not`; and
`gst`, the `periodEnd` of the GST period of the true date and whether its return
is `filed`. An open date has no `moved`. A dry run of an undo answers only `moved`,
and `{}` when nothing moves or the journal is undone already.

Any other `bookOn`, also one sent for a date that is open, is refused with
`book_on`. When the ledger's lock cannot be read and no `bookOn` is sent, a
date after the closed books is judged as open and the entry is queued for the ledger to judge; one
on or before them is still refused with `period_locked`. With
`bookOn` sent and no answer from the ledger, the answer is `unavailable` and
nothing is written.

`GET /api/journals/{id}` answers `journal`, as in the list, and `written`, its
lines as they were written: `account`, `side`, `amount` (with its GST; in an
answer, minor units and `currency`, so 115.00 is `"11500"`), and
`tax`, `reason` and `supplyInfo` (the tax invoice) where they were said. An id
with no journal answers `not_found`.

`GET /api/journals/choices?date=YYYY-MM-DD` answers `accounts`, those a journal
may name, and `taxCodes`, those of the date; without `date` it is today in the
books' time zone.
`registered` is false and `taxCodes` empty when the business is not registered
for GST on that date. An account with a `role` of the GST or clearing accounts
takes only the code `outside` while the business is registered, except that the
account with the role `tax` then also takes `input_adjustment`, a
[typed box 9 adjustment](#journals), which `taxCodes` does not list. An empty date,
one before 1900 or one that is no day answers `bad_request`, and a tenant whose books are not set up is refused
with `no_books`.

Both are for who may read the books and need no unlock.
