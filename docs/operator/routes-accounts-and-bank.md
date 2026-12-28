# Routes for accounts, opening balances and bank lines

## Accounts, opening balances and bank lines in the browser interface

The interface reads the chart of accounts and the opening entry, imports a
[chart](chart-and-opening-balances.md#import-the-chart) and books [opening balances](chart-and-opening-balances.md#book-the-opening-balances) from
the same files as the commands, each also as a dry run that writes nothing. It
also codes a bank line by the rules of `bank code`; that posting stays `pending`
until `outbox run` or `outbox deliver` sends it. To
book opening balances, `serve` needs the [ledger settings](database-and-settings.md#settings) the commands use and the
scopes `ledger.accounts` and `ledger.post` (and `ledger.read` for the reversal of
a pay run), and sends what is pending for the
tenant when an opening entry is booked. With neither `ACCOUNTING_CORE_ADDRESS`
nor `ACCOUNTING_LEDGER_ADDRESS` set it warns at start, and bookings stay pending
until `outbox run` or `outbox deliver`. With either set, it starts only with every ledger setting.
With `ACCOUNTING_LEDGER_ACCESS=read` it reads the ledger for the reports and sends
nothing, so `ledger.read` is enough and bookings stay pending until `outbox run`
or `outbox deliver`. Unset or `post`, it sends as above; any other value is
refused at start.

| Route | Takes |
|---|---|
| `GET /api/accounts`, `GET /api/opening`, `GET /api/bank/accounts`, `GET /api/postings/waiting` | Nothing. In `accounts`, one that a role or payroll takes has `reserved` true and cannot become a bank account; others have no such field. |
| `GET /api/menu/figures` | Nothing. What waits for somebody, each only for a person who may open its screen, and left out otherwise: `bankAccounts` with `toCode`, the lines still to code, `held`, those waiting for a decision, and, when there are any, `heldLine`, the id of the newest of them, which `GET /api/bank/accounts/{id}/lines` takes as `line`, `draftBills`, the draft bills waiting for approval, `heldInvoices`, `refusedBookings`, `payRuns` with `held` and `notBooked`, `openingGst`, `true` while [GST of unpaid items at the start](open-items.md#gst-on-unpaid-items) waits to be moved, and `gstReturn`, the next to file with `days` to its due date (negative once late, `null` with none or for a business not registered). |
| `GET /api/postings/refused` | Nothing. The 100 oldest bookings the ledger refused or holds differently that nothing has taken over, as `bookings`, with how many there are in `total`: each with `key`, `date`, `what`, `amounts`, `state`, `reason` and `action`; one about a bill, the reversal of a voided one included, also `bill`, its id. `state` is `refused`, or `conflicted` when the ledger already holds a different entry under the same reference: sending it again does not help, the books have to be compared. |
| `GET /api/bank/balances` | Nothing. Answers `date`, today in the books' time zone, and for each bank account `books`, the ledger's balance that day, debits less credits (`null` when this server is set up without the ledger), `bank`, the last balance a bank feed gave, with the sign the feed gave it, and when, and `pulledAt`. |
| `POST /api/bank/accounts` | JSON `code`, `label`, `mapping` as in [Bank accounts and statement files](bank-accounts-and-coding.md#bank-accounts-and-statement-files), and if wanted `currency`, `EUR` or `USD`, `firstDate` and `kind`, `call` or `term`. Answers the `id` and the `firstDate`. Sent again it is refused (`account_taken`); `GET /api/bank/accounts` shows the account. Without `firstDate`, books with no opening balances that stand and no bank account yet refuse it (`first_date`), as they refuse a date that does not fit them. |
| `GET /api/bank/accounts/{id}/mapping`, `POST` the same | `GET`: nothing. `POST`: JSON `mapping`, which replaces it as `bank mapping` does. |
| `GET /api/bank/accounts/{id}/lines` | `before`: the `next` of the page before, to read older lines; or `line`, a line's id, for the page that holds it (not with `before`; 404 when the list does not have it, so with `open=true` also a line that is coded); `open=true` for only the lines still to code and the held lines that wait for a decision (they are decided through the line's `held` route before they can be coded), on each page. Each line says in `files` how many files are on it. With `open=true` and no `before`, also answers `open`, how many are still to code, and `held`, how many wait. `newer` is true when lines newer than the page come before it. |
| `GET /api/bank/lines/{line}/choices` | What a coding of the line may name: `accounts`, `taxCodes` with their reasons and whether a part with the code says `supplyInfo` (no codes while not `registered` on the line's date) and `documents`, for money in the open invoices and for money out the open bills and the invoices to [refund](../guide/credit-notes.md#refunding-money-already-paid), in the line's currency, one owing exactly the line's amount first, then the oldest, 200 at most. An invoice to refund has `kind` `invoice` like any other and `outstanding` without a sign: what can be refunded. Its part in a coding is that amount or less with a minus, such as `"-10.00"`. Invoices another system sent are left out of `documents`: a bank line does not pay them. For money in, `billed` lists them instead, paid or not (only those in the line's currency when that is not the home currency), each with `number`, `party`, `total` (what the invoice came to, not what is still owed) and, when known, `account`: the code of the clearing account that its latest payment into one went to, or of the only clearing account there is; `usedBefore` is `true` when a payment of the invoice went there, so the account is not only supposed. 200 at most out of the 1000 newest, those the line's text names or with exactly its amount first, then the newest, and the field is left out when there are none. For a home currency line, `foreignDocuments` lists the open invoices or bills in EUR or USD that a part can pay with [`settles`](bank-accounts-and-coding.md#paying-a-document-in-eur-or-usd), by their direction: `outstanding` is in the document's currency, the oldest first, 200 at most, and the field is left out when there are none. An invoice to refund in EUR or USD is not offered. For money in on a home currency line, a gateway clearing account among `accounts` that has held EUR or USD has `holds`, those currency codes, money the ledger has not taken included; the field is left out for every other account. `last` is what the latest coding of a line with the same bank text and direction used, or `null`: its `contact` (or `null`), and its `account`, `tax` and `reason` where it had exactly one and paid no document. Nothing is booked from it. |
| `POST /api/bank/lines/{line}/coding/plan` | JSON `parts`, as [`bank code`](bank-accounts-and-coding.md#coding-a-bank-line) takes them. If wanted `contact`, `{"id": …}` or `{"name": …}` (1 to 200 characters), and `note`, one line of at most 500 characters. Writes nothing and answers `plan`, what saving would book; its `hints`, part of the digest, warn that money coded as a sale may pay an invoice only while one entered here is still owed or the books have a gateway clearing account, so a change in either is `plan_changed` on saving. In it a name that no contact has yet comes with `id: null`. Where settling in EUR or USD makes a gain or loss, `exchange` gives it in the home currency, a gain above zero and a loss below: on each of `paid` where the booking holds it for that document, and otherwise once beside `paid`, for the whole line. That is so when money leaves a EUR or USD account, unless the line is a single part that pays a document, and when money comes into one with a part that takes more from a gateway account than arrived. A plan never has both, what it gives adds up to the line's gain or loss, and it is left out where there is none. A payout's own gain or loss is not in `exchange`: `entry` shows it. An `amount` in `parts` is a decimal string such as `"-10.00"`; the answered amounts are in minor units. A line dated [in a locked period](journals.md#in-a-locked-period) is answered for the first open day: `moved` says it, as for a journal. It needs no `?bookOn=`; one that is not that day is refused with `book_on`. A `no_rate` detail's `value` is the line's currency. |
| `POST /api/bank/lines/{line}/coding` | JSON `parts`, the `plan` of the dry run and the same `contact` and `note`: leaving one out or changing it is `plan_changed`. A `name` uses the contact with that name, ignoring case, spaces at the ends and repeated spaces (of several, one typed here before a sent one), or makes one. Books only that: 409 with the detail `plan_changed` if it has changed (plan again), or `coded` if the line is coded, also by this same request sent before: `GET` shows that coding. For such a line `?bookOn=` names the first open day; without it the write is refused (400 `refused`, detail `period_locked`, its `value` that day), and any other day is `book_on`. |
| `GET /api/bank/lines/{line}/held` | Nothing: in `candidates`, the lines a held line may be. |
| `POST /api/bank/lines/{line}/held` | JSON `same`, a candidate's `id` as `bank same --as`, or `null` as `bank different`. 409 if the line is not held (`not_held`), as when a decision is sent again; 400 if `same` is not a candidate (`not_the_same`). |
| `POST /api/bank/accounts/{id}/uploads?dryRun=true\|false&add=2,5` | A bank file as `text/csv`, up to `ACCOUNTING_WEB_CSV_BYTES`, read as `bank import` reads it. With `dryRun=true` nothing is stored; without it the file is stored, its `new` rows and the `known` or `possible` rows whose `row` is named in `add` (the header is row 1). Answers each row with its `verdict` as `bank import` marks it and whether it is `chosen`, the counts `zero` (rows of zero) and `early` (rows before the first date), and `upload`, `null` when nothing was stored, as when a saved file is sent again. |
| `GET /api/bank/accounts/{id}/uploads` | `before`: the `next` of the page before; an id that is no upload of this account answers an empty last page. Answers `uploads`, newest first and 50 a page, each with its `id`, the `{upload}` of the route that removes it, its `source` (`file` or `feed`), `at`, `removedAt`, how many `lines` it brought (without those since decided to be the same as another), how many of them are `excluded` or `coded`, and their first and last dates, `from` and `to`, both `null` without lines. |
| `POST /api/bank/uploads/{upload}/remove` | An empty JSON object. Removes an uploaded file as [`bank remove-upload`](bank-accounts-and-coding.md#take-lines-back) does and answers how many lines went. 409 while one of them is coded; 400 for a feed's lines (`feed_line`) or a removed upload (`no_upload`), which is also what a repeat gets after an answer was lost. |
| `POST /api/bank/lines/{line}/files` | One PDF, JPEG or PNG of at most 20 MiB as the body, with its `Content-Type` and `Content-Length`, and its name, percent encoded, in the header `file-name`. Stores the file and attaches it to the line, coded or not; the file stays on the line when a coding is undone. Answers its `id`, `added` (`false` when the books already held these bytes), `on` and `storage`. `on` is there when the file is held already and something else has it: its `kind` (`draft`, `bill`, `invoice`, `line` or `journal`) and `id`, the first of them when there are several. It is left out for a role without `files.read`. Storing and attaching are one step: 404 stores nothing. 415 `unsupported_media_type` for another `Content-Type`, 413 `too_large` above 20 MiB, and 400 `refused` with the detail code `file_type` when the bytes are none of the three, `file_empty` or `file_quota`. Near the quota a repeat of an upload can be refused although the first one arrived; the line's list shows it. Two uploads at once for one set of books and four in all, the fourth only for books with none running; over that 429 with `Retry-After`. An upload slower than 64 KiB a second after the first 10 seconds is cut off. Photos are kept unchanged, with what they say about where they were taken. |
| `GET /api/bank/lines/{line}/files` | The files on the line, oldest first, each with `id`, `name`, `type`, `bytes` and `addedAt`, and `storage`: `usedBytes`, `quotaBytes` and `nearlyFull`. |
| `POST /api/bank/lines/{line}/files/{file}/remove` | An empty JSON object. Takes the file off the line; the file itself is kept. 404 when the line does not hold it, also on a repeat after a lost answer. |
| `GET /api/files/{id}` | The file as it was uploaded, as a download. |
| `POST /api/bank/lines/{line}/excluded` | JSON `reason`, 1 to 200 characters to leave the line out, or `null` to take it in again. 409 while the line is coded; 400 for an unknown line or one of a removed upload (`no_line`) or a reason that does not fit (`reason`). |
| `GET /api/bank/lines/{line}/coding` | Nothing: the coding of the line, with its `key`, its `contact` (`id` and `name` as booked) and `note`, its state and the ledger's refusal, and in `undo` the state and refusal of its latest reversal, if any. A coding with a part whose tax invoice was not held, and is not recorded as got, has `supplyWanted: true` for someone who may record it, and one whose recording can be taken back has `supplyWithdrawable: true`. |
| `POST /api/bank/lines/{line}/coding/supply-info` | JSON `key` of the coding and `heldOn`, the day its tax invoice was got, not after today in the books' time zone: what `POST /api/bills/{id}/supply-info` records for a bill, for a purchase coded straight from the line. Answers `bankLineId` and `heldOn`. Sent again with the same day it answers the same, unless it was withdrawn in between, when it records it anew; a day after today is refused with status 400 and the detail `bad_date`, one not written `YYYY-MM-DD` with status 400 and the detail `date`, another day than the one recorded, or a coding with nothing left to record, with status 400 and `held_already`, and a `key` with no coding that counts with status 409 and `not_coded`. 404 for a line that is not there or was removed. |
| `POST /api/bank/lines/{line}/coding/supply-info/withdraw` | Needs what recording it needs. JSON `key` of the coding; answers `bankLineId`. Takes back what the route above recorded, so the purchase is unclaimed again and can be recorded with another day. Sent again, or for a coding that still waits for its tax invoice, it changes nothing and answers the same. Refused with status 400 and `claimed` while a return holds tax of the recorded parts, with `held_at_coding` when the line was coded with the supply information held (undo the coding instead) and with `no_tax` when the coding has no tax, and with status 409 and `not_coded` for a `key` with no coding that counts. 404 for a line that is not there or was removed. The coding read with `GET /api/bank/lines/{line}/coding` has `supplyWithdrawable: true` when this can be done by the person asking. |
| `POST /api/bank/lines/{line}/coding/undo` | JSON `key` of the coding. Books its reversal and answers `undo` with its state; sent again it books nothing more unless the ledger refused the reversal, which is then tried again, and for a coding whose reversal is booked it answers `booked` even if the line has been coded anew. A coding the ledger conflicted is refused with 400 (`not_booked`), and one that paid an invoice refunded since with 400 (`refunded`): undo the refund first. One whose GST a supplier's credit note has changed is refused with 400 `refused`, whose detail has the code `credit_adjusted` and the credit note's `id` as `value`: undo that credit note first. One whose tax is written off is refused with 400 (`written_off`): undo the write-off on the bill first. One whose money in a EUR or USD account has been paid out since is refused with 400 `refused`, whose detail has the code `spent`: take those payments back first. One that is booked while the ledger holds another entry under the key of its reversal is refused with 400 `refused`, whose detail has the code `conflicted`: sending it again does not help. 409 while the coding is `pending` (`coding_pending`) or if the line has no coding with this key that counts (`not_coded`). The line is coded again once the reversal is `booked`. When the day the coding was booked on is locked, it is refused with `period_locked` unless `?bookOn=` names the first open day, as [in a locked period](journals.md#in-a-locked-period). With `?dryRun=true` it writes nothing and answers only `moved`, or `{}` when nothing moves. |
| `GET /api/proposals` | `proposals`, the signed-in user's own that wait, oldest first, each with `id`, the digest `plan` as prepared, which is the one confirming sends, the `assistant`'s client URL, `expires` (ISO 8601), the bank `line` (`id`, the bank `account`'s name, `date`, `amount`, `decimals`, `description`), `coding` as `…/coding/plan` answers it now, with `moved` when the line's date is locked (`null` if it cannot be coded) and `problems`, empty only if it can be confirmed: each a `code` of `…/coding/plan`'s refusals with its `row` and `value` if it has them (for `no_rate` the `value` is the currency), `books_moved` if it would now book something else or show other words about it (also after an upgrade that rewords a warning), or `connection_ended` or `assistant_not_allowed` as confirming answers them. |
| `POST /api/proposals/{proposal}/confirm` | JSON `plan`, the digest of the [assistant's proposal](browser-interface.md) as the person saw it. Books its coding as `…/coding` does and answers `coding`. For a line dated in a locked period `?bookOn=` is the `bookedOn` of `coding.moved`; without it the confirm is refused (400 `refused`, detail `period_locked`, its `value` that day), and any other day is `book_on`. 409 with the detail `proposal_changed` if it is not waiting (replaced, rejected, expired, another user's, or already confirmed: `GET /api/bank/lines/{line}/coding` shows what was booked), `plan_changed` if `plan` is another or the coding would now book something else or show other words about it, as for `books_moved` above (the first open day alone is not something else; foreign money valued differently on it is), `coded` if the line has been coded meanwhile, `connection_ended` or `assistant_not_allowed` if the assistant's connection has gone, which sending again does not mend. |
| `POST /api/proposals/{proposal}/reject` | Nothing: removes a waiting proposal and answers 204. 409 `proposal_changed` if it is not waiting, also when sent again. |
| `POST /api/bills/{id}/supply-info` | JSON `heldOn`: what `open-items supply-info` records, for the bill with this `document.id`. Sent again with the same day it answers the same, unless it was withdrawn in between, when it records it anew; another day, or a bill already held, is refused with status 400 and the detail `held_already`. |
| `POST /api/bills/{id}/supply-info/withdraw` | Needs what recording it needs. No body; answers `documentId`. Turns the bill's supply information back to not held, however it came to be held: its tax leaves `lines` of a return preview for `unclaimed`, and can be recorded as held again. Nothing is posted. A bill with such tax that is already not held answers the same. Refused with status 400 and the detail `claimed` once a recorded return holds tax of the bill (amend that return), `credited` once a credit note has given back tax of it as claimed (the bill then stays held: there is no way to withdraw it), and `no_tax` for a bill with no tax that needs supply information. |
| `GET /api/accounts/roles` | Nothing. Answers `roles`: each [account role](tax-and-account-roles.md) but `gateway_clearing`, with the `code` of the account that has it, or `null`, and `used`: the codes of the accounts that have entries. |
| `POST /api/accounts/roles` | JSON `role` and the account's `code`, as `accounts role` takes them, for the roles the `GET` lists; needs `accounts.roles.update`. Answers `changed`, `false` when the account already had the role. The role moves from the account that had it, and the [rules of the command](tax-and-account-roles.md#tax-registration-and-account-roles) hold. |
| `POST /api/accounts/import` | The chart as `text/csv`; `dryRun=true` to write nothing. |
| `POST /api/opening/gst` | JSON `difference`: the `gst.difference.amount` that `GET /api/opening` answered; needs what booking the opening needs. Books the [move of unpaid GST](open-items.md#gst-on-unpaid-items) and answers its `key`. Refused with `bad_request` when the body does not name an amount in minor units, `difference` (409) when the amount has changed, `settled` (400) when there is nothing left to move, as after an answer that was lost, `closed_books` (400) while the books are closed through the opening date or later, and `no_role` (400). `gst` in the `GET` is `null` when nothing is to move, `{ needs }` naming missing account roles, or `date`, `from`, `to`, `carried`, `held` and `difference`, with `closed`, the day the books are closed through, when that stops the move. |
| `POST /api/opening` | The balances as `text/csv`; `date`; `dryRun=true`, or else `difference`: the `difference.amount` the dry run returned, signed and in minor units, which may be left out when it is `0`. |

A refusal for an account role that no account has has the detail code `no_role`
(for a tax code `no_tax_account`, and to approve a bill without `payable` or
`tax_pending` `no_chart`). Its `value` names the missing roles, separated by
spaces, in no set order: all those the request needs, and for an invoice another
system sent, all those that such invoices and their payments are booked to.

A bank account is answered with its `currency`, that currency's `decimals`, the
`firstDate` its lines start on and its `kind`: `call`, `term`, or `null` when
none was given.

The lines of a bank account come newest first, 100 to a page. A later upload of a
day comes before an earlier one, and the lines of one upload keep the order of the
file or feed request: the last is the newest, unless its first date is after its
last, which makes the first the newest. A line keeps its place from when it was
first stored. `amount.amount` is
in minor units: money in is positive and money out negative. `{id}` is the
account's `id`, not its `code`. An excluded line is listed with `excluded`, the
reason as it was typed, otherwise `null`; lines of a removed upload are not
listed. `held` is `true` for a line from a bank feed that waits as a possible
duplicate and does not count. `next` is `null` on the last page, and belongs to
the account it was answered for. A `before` that is no such value answers 400;
an account the tenant does not have answers 404.

`coding` is `null` for a line with no coding that counts, and otherwise holds the
`state` of its posting: `pending`, `booked` or `conflicted`. It also has `late`,
`true`, when what it books in a foreign currency account is dated before money
that had already been taken out of that account when it was coded; otherwise the
key is absent. A line of a home currency account has it too where its coding
takes money from a foreign currency account. It goes when the posting that took
the money out is undone, refused or conflicted.
A coding the ledger
refused no longer counts: `GET /api/bank/lines/{line}/coding` still shows it.
The plan and the save answer a refusal with the reasons `bank code` gives as
`error.details`, with status 409 for `coded` and `plan_changed` and 400 for the
rest. For the whole line: `bad_parts`, `no_line` for a line that is
not there, `excluded`, `held`, `gone`, `before_start`, `no_amount`, `sum`,
`bad_contact`, `bad_note`, `no_contact`, `no_role`, and `not-built` for a
document paid on a line that draws more from a gateway account than arrived. For
one part, with its `row` and `column`: `bad_amount`, `unknown_account`,
`account`, `unknown_document`, `twice`, `paid_already`, `outstanding`,
`tax_code`, `unknown-tax-code`, `tax-reason`, `supply_info`, `not-registered`,
`no_tax_account`, `no_role`, `opening_gst` ([unpaid GST at the start](open-items.md#gst-on-unpaid-items)
is not settled; bill payments, set-offs and credit notes refuse it too),
`paid`, `too_large` and `not-built`.

A part sent to pay an invoice or bill in EUR or USD from a home currency account
also has `settles`, [the amount in the document's currency](bank-accounts-and-coding.md#paying-a-document-in-eur-or-usd).
It is refused at column `settles` with `bad_amount` when it is missing or has
another sign than `amount`, and with `bad_parts` for a document in the line's own
currency. In the answer, a `paid` entry's `amount` is in the document's currency
and its `tax` in NZD, each with its currency code.
A part for a
[payout from a gateway account](bank-accounts-and-coding.md) in USD or EUR also
has `currency`, `taken`, `fee` and `feeAccount`, and can be refused with
`bad_currency`, or with `bad_parts`, here with its `row` and `column`, when it
has no fee but names `feeAccount`, `tax`, `reason` or `supplyInfo`. Its fee is
in `currency`, its `amount` in the home currency. For the whole line,
`unsettled` says that money taken into the gateway account has not reached the
ledger yet, so send the same parts again later. Taking more than the gateway
account holds is not refused: the account goes below zero, and the plan's
`warnings` say so. `overdrawn` still refuses a line in USD or EUR that takes out
more than its account holds. It also refuses a line that puts money from a USD
or EUR bank account into a gateway account when that would take a value below
nothing from the bank account: code the money that came into it first.

A refused file answers 400, 409 or 413 with `error.details`, each a `code` with
its `row` and `column` where it has them, the first 20 only. Rows and columns are those of the file.
The codes are `no_books`, `too_large`, `not_utf8`, `bad_quotes`, `bad_header`,
`too_many_rows`, `field_count`, `bad_code`, `repeated_code`, `bad_name`,
`bad_type`, `type_changed`, `bad_amount`, `unknown_account`, `both_sides`,
`bad_date`, `future_date`, `long_description`, `bad_add`, `nothing_to_book`,
`difference`, `opening_exists`, `opening_added` (an
[added entry](chart-and-opening-balances.md#add-money-in-eur-or-usd-later) stands), `reversal_pending`, `bank_first_date`, `pay_run_date`,
`journal_before_opening` and `history_covers` (an [imported year](earlier-years.md#earlier-years)
ends after the opening date). `reversal_pending` passes once the reversal is booked.

The entry answered, and the one read, is the first opening entry: one added later
is not in it. It has one of the states of
[delivery to the ledger](ledger.md#delivery-to-the-ledger). Sending the same file, date
and difference again books nothing new: it answers the same entry and sends it
again if it is still pending, so a request with no answer can be repeated.
