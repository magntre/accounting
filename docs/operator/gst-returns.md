# GST returns

The commands use `books` and `$MAGNTRE_HOME` as set up under
[Books](../../deploy/README.md#books) for the installation bundle. `<tenant>` is
the id in `$MAGNTRE_HOME/tenant`.

Nothing is sent to Inland Revenue from here: you file the return with them and
then record it. `POST /api/tax/returns/preview` answers the boxes of a return and
what is behind them. Each preview is kept, so that it can be filed by its `id`
while its items are still booked. It needs the `tax.returns.read` permission. It takes JSON
with `periodEnd`, the last day of a taxable period. Without it you get the last
one that has ended by today in the books' time zone, or the running one while
none has. A `periodEnd` that ends no period answers `refused` with the code
`period`, books not registered for GST `not-registered`, and any unknown field
`bad_request` with the code `field`.

`late` lists, by the recorded period they belong to, items no return has taken.
Each has the `advice` `include`, `amend` or `reason_needed`, and `included`. To
change what is taken, send `late` with `periodEnd` and `include`, or the reasons
asked for, out of `lateReasons`.

Once a [supplier's credit note](../guide/credit-notes.md#a-suppliers-credit-note)
has given back GST already claimed, do not go back to a version from before
those credits: it would add the amount to box 11 instead of box 9.

`POST /api/tax/returns` records the return as filed and needs
`tax.returns.file`. It takes the `previewId`, which is the `id` of a preview, `filedOn` (the day Inland Revenue
got it, as `YYYY-MM-DD`: after the period ends and not after today in the books'
time zone), and may take a `reference` of up to 100 characters and
a `note` of up to 500. It records exactly what that preview listed and answers
what `GET /api/tax/returns` does: each record with its `state`, `filed`,
`external`, `withdrawn` or, after an amendment, `requested`, `accepted` or
`declined`, and unless it is `external` its `boxes`, `filedOn`, `reference` and `note`.
Only a `withdrawn` record also has `was`, `never_sent` or `sent_differently`.
A period is recorded once, after it has ended, earliest first,
and if it starts after the opening balances, with every posting up to its end
booked. When box 15 differs from the tax of the items, the difference is posted
between the accounts with the roles `tax` and `tax_rounding`, dated the period
end. A difference over one cent for each taxed item needs a `note`. If the ledger
refuses that posting, no later return is recorded until the cause is fixed and
`books tax post-rounding --tenant <tenant> --period <end>` or **Book it again** on **Refused bookings** has sent it again.

When the books are locked for the period end, that difference is booked on the
first open day, and the posting keeps the period end as its true date (ADR 0020).
Recording the return, accepting an amendment and `post-rounding` do that only
when that day is named: `bookOn` in the two requests, `--book-on` for the
command. Without it they are refused with `period_locked`, whose `value` is the
first open day, and nothing is written; any other day is refused with `book_on`.
If the lock cannot be read and no day is named, a date after the closed books goes
to the ledger as it is and the ledger judges it, while one on or before them is
still refused; with a named day nothing is written and the request
is answered as unavailable (503), to be sent again. With no difference to book, a
named day need not be the first open day, but it still has to be a date, and the
lock still has to be readable.
A return without a difference, and a declined amendment, book nothing and need no
day. Before anything is written, the preview answers `moved`, with `bookedOn` and,
when the difference will count in another financial year, `years` (no `moved`
when the lock cannot be read);
`GET /api/tax/returns/<id>/outcome/plan` answers the same for an amendment that is
waiting, with `rounded: true` when accepting it also books a rounding (no
`rounded` otherwise). A check of the tax account to a date before the booked day shows the
difference in the return and lists the posting as booked later.

It answers `refused`, status 400, with the code `no_preview` (preview again),
`period_open` (wait until the period has ended), `filed`, `earlier_period`
(record the earlier period first), `incomplete` (mark it as filed elsewhere),
`unsettled` (send it again once the ledger has booked the postings; one it
refused is not booked by waiting, see the preview's `holding`), `rounding`
(send a `note`), `filed_on` or `no_role` (give the roles). If an answer is lost,
sending the request again is safe: a period is recorded once. A `filed` answer
then means the period is recorded, not that your request is what recorded it:
read `GET /api/tax/returns` to see what is there, and which period is `next`.

`GET /api/tax/returns` lists every version of every return and says which period
is `next`. A period stands as its highest `version` whose `state` is `filed`,
`external` or `accepted`.

To change a recorded return you ask Inland Revenue to amend it, then record what
they did. `GET /api/tax/returns/<id>/untaken` lists what no return has taken up
to the end of that period, without purchases whose supply information is not
held, which cannot be claimed yet. `POST /api/tax/returns/<id>/amendments` takes
up to 1000 `dueIds` out of that list, `requestedOn` (the day you sent the request) and,
like filing, `reference` and `note`. It stores a new version, `requested`, whose
`boxes` are what you ask for; for a period filed elsewhere they, and its entries,
are the change only, and the record says `changeOnly`. `POST /api/tax/returns/<id>/outcome`, with the `id` of that version, takes
`outcome`, `accepted` or `declined`, and `decidedOn`. An accepted version counts
from then on and its rounding is posted. Declining frees its items. Both need
`tax.returns.file`; reading needs `tax.returns.read`. A period has one request
waiting at a time. Both calls answer the whole list, where the new version is
the one with the highest `version` of that period.

`requestedOn` is after the period ends and `decidedOn` not before `requestedOn`,
and neither is after today where the books are. An unknown id answers
`not_found`. A refusal has one of these codes: `requested` (a request is
waiting), `requested_on` or `decided_on` (the date is outside those bounds),
`unsettled` (try again once the ledger has booked the postings), `not_untaken`
(read the list again), `rounding` (send a `note`), `not_requested` (that version
is not a request), `decided`, `withdrawn` (the return is withdrawn), `no_role`
(give the roles), and `not-registered` or `no_books` as for a preview. After a lost answer, `requested` or `decided`
says only that a request or an outcome is recorded: read the list to
see which one, also before asking again, because once a request is declined the
same one would be recorded anew. An amendment that Inland Revenue made
differently cannot yet be recorded.

A return recorded here by mistake, never sent or sent with other figures or on
another day than recorded, is withdrawn with `POST /api/tax/returns/<id>/withdraw`
(`tax.returns.file`): `was` (`never_sent` or `sent_differently`), `reason` (up to
200 characters), the authenticator `code` and, in a locked period, `bookOn`. The
return stays listed as `withdrawn` and nothing counts it: its entries can be
counted again and its rounding is reversed. Then record the period again: it
gets the next version. A return of a closed period is withdrawn too: nothing is booked in
that period.
Payments coded to GST stay as they are. It answers what `GET /api/tax/returns`
does, or `not_found` for an unknown id. It refuses with `withdrawn`,
`filed_elsewhere` (take that back instead), `amended`, `later_return` (withdraw
the later one first), `rounding_unsettled` (try again once the ledger has booked
the rounding entry), `period_locked` (send `bookOn`, the day
the refusal gives as its `value`), `book_on` (that day cannot take the
reversal; a `value` is the day to send, and none means send no `bookOn`). It refuses a code with
`code_wrong`, `code_wait` (try again after the time it gives), `not_enrolled` or
`authenticator_not_set_up`. Send a
new code with every try: one code is taken once, also by a request that is then
refused. After a lost answer, `withdrawn` means the return is withdrawn. A return that was sent
as recorded but is wrong is amended, not withdrawn.

A period you filed elsewhere, such as one before these books, is recorded with
this command, earliest first, once it has ended and every posting up to its end
is booked. It stores no figures and takes what a preview of that period would
count without choices: the items that count in it and the late items included
by default. It leaves purchases whose supply information is not held:

```sh
books tax mark-external --tenant <tenant> --period 2024-09-30
```

It is taken back on the GST return page, or with the route below.

The GST return page records several at once. `GET /api/tax/filed-elsewhere`
(`tax.returns.read`) answers `periods`, the ended periods not yet recorded that
began on or before the day of the opening balances, earliest first, and `next`,
the period after them or `null`. Each of `periods` carries `entries` and `gst`:
how many entries of these books, and how much net GST, the returns through that
period would take. `POST`
(`tax.returns.file`) with `through`, the last day of one of them, records every
period up to it as the command does, or none, and answers as
`GET /api/tax/returns`. It refuses with `period`, `period_open`, `filed`,
`unsettled`, `no_role` or `after_opening` (the period began after the opening
balances, which only the command records). After a lost answer, `filed` means
the periods are recorded.

`recorded` in the same answer lists the periods filed elsewhere that can be taken
back, latest first: those with no return made here, nor a change, for them or a
later period. `POST /api/tax/filed-elsewhere/take-back` (`tax.returns.file`) with
`from`, the last day of one of them, removes it and the later ones, frees the
items they took, and answers as `GET /api/tax/returns`. It refuses with
`not_elsewhere` or `later_return`. After a lost answer, `not_elsewhere` means the
periods are taken back. The events keep who did it and which periods.

`GET /api/tax/returns` lists what is recorded, newest first, and says
which period is `next`, `null` when the registration has no further one. A
recorded period is not previewed: asking for it answers `refused` with the code
`filed`, and without `periodEnd` you get the next one instead.

`GET /api/tax/returns/<id>` (`tax.returns.read`) answers one recorded return
with what it was made of: `lines`, and `late`, the items of earlier periods it
took, under their `period`, each with the `reason` given or `null` and, with a
reason, `reasonBy`, the name of who recorded that return (the operator's
name when a command did), for reading and not as an identifier. An item
keeps the `date` it was counted on when the return was recorded. For an
amended version they include the items of the versions that count before it.
`GET /api/tax/returns/<id>/export` (`tax.returns.export`) answers the same as
CSV. Its columns are named in its first row, and the column `row` says what each
line is: `version`, `state`, `change only`, `filed on`, `requested on`, `decided on`,
`reference`, `note`, `box`, `entry` or
`late entry`, whose `period start` and `period end` are those of the earlier
period. Its amounts are in dollars with two decimals, not in cents as in the
JSON. Both answer `not_found`, status 404, for an id that is no return of
yours. Tax records must be kept for seven years: keep this file with the backups.

An item booked into a recorded period afterwards is in `late` of a later
preview, under its period, and no longer counts in `unfiled`. Each has an
`advice`: `include`, `amend` or `reason_needed`, a `ground` saying why, and
`included`. A period filed elsewhere has no figures here, so tax it raises is
advised `amend` with the ground `no_figures`. To change what is taken, send
`late`, a list of up to 100 choices, one for a period, with `periodEnd` and, as
wanted, `include`, `reason` for every item of the period that asks for one, or
`reasons`, up to 1000 of them by item id, which win over `reason`; an id that is no
such item is ignored. Reasons are out of `lateReasons`;
another answers `refused` with `late-reason`. Without `include`, what is taken
follows the advice. An item asking for a reason stays out without one, and a
choice for a period with no late items does nothing.

`boxes` is keyed by the box numbers of the GST return, `5` to `15`, and `toPay`
is box 15: below zero is a refund. `rounding` is box 15 less the tax of the
lines, which were each rounded on their own. `period` has the `start`, `end`
and `due` date of the return. `lines` are what is in the boxes: the `date` the
tax counts (the day it fell due, or the later day a purchase's tax invoice was held), the tax `code`, `net`, `tax`, `gross`, and the bank line and
document it came from, where there is one. `bankLineId` is the bank line, or
`null`. `bankAccountId`, the bank account of that line, is in the item only when
there is a bank line. `warnings` carries the codes `negative-sales`
and `negative-purchases` when refunds are more than sales or purchases. Showing
a box 5 below zero as it stands, and measuring the late-item percentage on the
output tax of the return that was wrong, and claiming a purchase's tax from the day
its tax invoice was held, are our readings and are still to be confirmed by
Inland Revenue.

It takes the tax of booked postings only; `unsettled` lists those that are not
booked and `uncodedLines` counts the bank lines up to the end of the period that
are not coded. `holding` names ten of those `unsettled` counts, the earliest by
posting date, each with `what`, `date` and `state`: `pending`, `refused` or `conflicted`. A purchase with no supply information held is listed in
`unclaimed` and is in no box; for a bill, see
`open-items supply-info`, to take the recording back while no return holds its
tax, `POST /api/bills/{id}/supply-info/withdraw`, and for a purchase coded from a bank line,
`POST /api/bank/lines/{line}/coding/supply-info`, taken back the same way with
`POST /api/bank/lines/{line}/coding/supply-info/withdraw`
([the routes](routes-accounts-and-bank.md)). In the browser's preview an item
of either has `supplyWanted: true` for someone who may record it. The owner can
give up such a claim for one payment of a bill, with `POST /api/purchases/bills/{id}/write-off`
([the routes](routes-sales-purchases-and-reports.md)): it leaves `unclaimed`
and every later return, also when the supply information is recorded afterwards,
until the write-off is undone. Tax of an earlier period that has no recorded
return is in no box either: `unfiled.count` counts its booked entries, those
with no tax too, and `unfiled.items` lists the first 100.

`GET /api/tax/account?date=<date>` (`tax.returns.read`) sets the account with
the role `tax`, as the ledger holds it at that date, against what these books
put there. A positive amount is owed to Inland Revenue, so a payment to it is
negative. `balance` is the NZD lines of the account, and is `opening` (the
opening balances), plus `dues` (the tax of the transactions), plus `rounding`
(of recorded returns), plus `coded` (what else our entries moved), plus the NZD
lines in `others`. `movements` lists the entries behind `coded`: payments to
Inland Revenue and refunds from it, and also any difference between the tax of
an entry and what it moved on the account. A movement matched to a bank line
has its `bankLineId` and `bankAccountId`; both are `null` otherwise. A written-off claim is one such entry: `dues` still
counts its tax and `coded` takes it off again. `others` lists the lines that are no
booked entry of these books, each with its ledger `key` and its own currency.
`returns` lists each filed return and accepted amendment with figures whose
period ended by the date: `toPay` is box 15, or for an amendment of a filed
return the change of box 15, `settled` gives the date and entry of the first
movement after the period with a bank line and exactly `toPay`, or is `null`
(always for nil), and `difference` is `toPay` less the tax of its items and its
booked rounding, zero unless the rounding is not booked. `closingRounding`,
absent when there is none, lists the credit notes up to the date that moved only
rounding of GST when they [closed a document](../guide/credit-notes.md#when-the-credit-leaves-nothing-owed):
the document's `id`, `kind` and `number`, the `credit` number, the `date` it was booked on and
`amount`, positive when it adds to the tax to pay. `pending` sets the
account with the role `tax_pending` against the tax of unpaid invoices and
bills, or is `null` without that role. Its `by` lists the
invoices and bills behind `documents`, each with `id`, `kind`, `number`, `party`,
`date` and `amount`, the GST left on it, by date and then number. At most the
first 10,000 in that order are listed, and `unlisted` counts the rest, which
`documents` still includes. A foreign invoice or bill paid at
another rate can leave a difference there. It refuses with `no_books` (status
409), `no_role` (400) or `too_large` (413: more than 100,000 lines on the
account up to the date, or the ledger took over 20 seconds to give them; an
earlier date has fewer). `unsettled` lists postings not booked.
