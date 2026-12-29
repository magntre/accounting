# Routes for sales, purchases and reports

## Sales and purchases in the browser interface

| Route | Takes and answers |
| --- | --- |
| `GET /api/sales/invoices`, `GET /api/purchases/bills` | `show`: `open` (left out: the same), `paid` or `all`. Open means owing something, or with a payment that is not in the books; paid is every other one, except a void one, which is only in `all`. `search`: up to 100 characters of the number, of the name on the document or of its contact's name, ignoring case, spaces at the ends and repeated spaces. `before`: the `next` of the page before, sent with the same `show` and `search`. Answers `documents`, newest document date first and up to 100 a page, each with `id`, `number` (empty for a bill that has none), `party`, `date`, `dueDate`, `sent` (another system sends it), `currency`, `decimals`, `total`, `paid`, `credited` (by credit notes and bad debt write-offs), `owing` and `notBooked`. |
| `GET /api/sales/invoices/{id}`, `GET /api/purchases/bills/{id}` | The same fields, paid ones included, and `payments`: `date`, `amount`, `from` (`bank` for a coded bank line, `sender` for the system that sent the invoice, `other` for a bill paid with other money, a set-off or a refund through a gateway, which also has an `id`; a use of [money held for the customer](bank-accounts-and-coding.md#money-held-for-customers) is `other` with an `id` and `held: true`; a set-off also has `setOff`, the other bill's id as `bill` and its `number` (empty if it has none), and its `amount` is below zero on the credited bill; one whose GST a credit note changed also has `adjustedBy`, that credit note's `id` and `number`) and `booked`: `booked`, `pending`, `not_booked`, `dealt` (refused, then marked as dealt with: it has the `note` given, and counts neither as paid nor as not booked) or `reversed`, with `undoing: true` while its reversal is still on its way to the books, when it stays counted and `actions` offers no undo for it; `held` on a sales invoice, for someone who may write credits: the [money held for the customer](bank-accounts-and-coding.md#money-held-for-customers) that can be used on it, absent when there is none; `setOffs` on an open bill, for someone who may pay bills: the supplier's other bills with money owed back that can be set off against it, each with `bill` (send it as `from`), `number` (empty if it has none), `date` (that bill's date) and `owed` (`amount` and `currency`), ordered by number; send as `amount` at most the smaller of `owed` and what is still owing on this bill; judged as of today, a locked period aside, and absent when there is none; also `lines`, `credits`, `bankLine`, `refusal`, `booking` and `actions`, what the signed-in user can do with it now, `credit` among them on a sales invoice while a line has something left to credit, `write_off_debt` on a sales invoice in the books' currency with something that can be written off, `refund` on one that owes money back, and `credit` on a bill approved here while a line has something left to credit, which may take back money already paid, `undo_credit` for someone who may write a credit note while a booked one is on the document, a credit note in `credits` having `undoing: true` while its undo is on its way to the books (and `kind`, `bad_debt` or `recovery`, when it is not a credit note but a write-off or money recovered after one; no route takes a recovery yet), and `supply_information` or `withdraw_supply_information` on a bill whose tax invoice can be recorded or taken back; and `contact`: the `email`, `country`, `addressLines` and `taxNumber` of the document's contact, `null` without one or without `contacts.read`. `history` is what happened to it, oldest first: `at`, `what` (`entered`, `received` from the sending system, `approved`, `booked`, `file_added`, `file_removed`, `paid`, `payment_undone`, `credited`, `credit_undone`, `debt_written_off`, `debt_write_off_undone`, `debt_recovered`, `debt_recovery_undone`, `supply_information`, `supply_information_withdrawn`, `tax_written_off`, `tax_write_off_undone` or `voided`), `by` (a user's or operator's name, `null` when none is recorded), `name` (of the file or credit note, or the reason of a `tax_written_off`; `null` for every other entry, and for a file without `files.read`) and `amount` (`{ amount, currency }` for `paid`, `payment_undone`, `credited`, `credit_undone`, `debt_written_off`, `debt_write_off_undone`, `debt_recovered`, `debt_recovery_undone`, `tax_written_off` and `tax_write_off_undone`, positive, so `payment_undone` takes back a `paid`, `credit_undone` a `credited` and `tax_write_off_undone` a `tax_written_off`; else `null`; a refund of credited money is a `paid` with a minus, as in `payments`, and its undoing a `payment_undone` with a minus; a set-off is a `paid` on both bills, with a minus on the credited one, and its undoing a `payment_undone` on both). A payment, its undoing or a credit note is in it before the books answer, and leaves it if they refuse it or hold another entry for it. A voided bill is listed only with `show=all`, unless the books refused its reversal, and is read here: `owing` is then 0 unless the books refused the reversal (below), and `voided` gives `at`, `reason` and the `booking` of its reversal. On a bill, an item of `payments` or `credits` has `writeOffs` when tax of it can be [written off](gst-returns.md) or has a write-off that is not undone: `writable`, each with `due` (to send to the write-off route), and `written`, the latest write-off of each item, with `id`, `day`, `reason`, `undoable`, `booked` (`booked`, `pending`, or `not_booked` when the ledger refused it or holds another entry under its key, the latter also with `conflicted: true`), its `refusal` (what the ledger answered, or null when there is nothing to say), and `undoing: true` while its undo is on its way to the books; a refused write-off does not stand, so the same item can be in `writable` again beside it, and only such a row also leaves `written` once supply information is held or the payment is undone; a `conflicted` one still keeps its tax out of returns and holds its payment until an operator settles it; both with `line` (of the bill, from 1), `amount` in the books' currency and its `decimals`. `writable` is filled, `undoable` true (only when the undo would be taken, apart from a locked period) and `write_off_tax` and `undo_write_off` in `actions` only for someone who may write off. `taxInvoice`, only on a bill whose tax invoice is held for all its tax: `{ heldOn }`, the day recorded after the bill was entered, `null` when it was held as entered. `bookedOn`, only where the books were closed on its date: the day it was booked on, also given while that booking is still pending, not once it is refused or the bill voided. `voidOn`, only for someone who may void a booked document whose date is in a period closed in accounting: the day after that close, to send as `bookOn` when voiding it. The ledger is not asked, so a later lock held only there does not show; voiding then refuses and names the open day. A bill whose own entry the ledger refused offers neither supply information action. |
| `POST /api/purchases/bills/{id}/paid-other` | Owner only. A bill paid with money that is not the business's bank: a director's own money or a card. JSON `id` (a new UUID), `date` it was paid (after the opening date, not after today), `account` (the code of an equity or liability account without a role that is no bank account) and `amount`, a string of digits in the minor units of the books' currency, not more than is owing. Answers `{ "id" }`. Books debit payable, credit that account, with the tax that falls due on payment dated `date`. Sent again with the same content it answers `{ "id" }` and books nothing more; other content, or the content of a payment since undone or refused by the books, is answered 409 `payment_exists`: record it again with a new `id`. `?bookOn=` names the first open day when `date` is in a locked period, as for journals. With `?dryRun=true` it writes nothing and answers the whole booking: `date`, `entry` (each line's `code`, `name`, `side` and `amount`), `tax` (each tax row's `row`, the line of the bill counted from 1, its `code`, `net`, `tax` and `gross` that this payment brings due), `dueDay`, the day that GST is counted, when there is any, `warnings` when there is something to check (a bill whose tax invoice is not held), and, when `date` is in a locked period, `moved` with `bookedOn` and, when GST is counted, `gst` (`periodEnd`, `filed`); recording then needs `?bookOn=` with `moved.bookedOn`. A dry run with an `id` already stored is answered 409 `payment_exists`, also when recording it again would answer `{ "id" }`: then the detail's `value` is that `id`, the payment is recorded and nothing is to be done. Without `value` the `id` cannot be used again. A bill in another currency than the books is refused with `not-built`. Other refusals are 400 `refused` with the code in the details. A bill whose own entry the ledger refused takes no payment, set-off, bank line or change of supply information: each is 409 `conflict` with `entry_refused` in the details. |
| `POST /api/purchases/bills/{id}/set-offs` | Owner only. [Sets off](../guide/credit-notes.md#a-suppliers-credit-note) money a supplier owes on one bill against this bill. JSON with its UUIDs in lower case: `id` (a new UUID), `date` (after the opening date, not before the day the latest credit note of the credited bill was received, not after today), `from` (the `id` of the credited bill) and `amount`, a string of at most 15 digits, without a leading zero, in the minor units of the two bills' currency, which must be the same, not more than either `from` owes back or this bill is owing. One entry within the payable account: debit for this bill, credit for the other, with the tax of this bill that falls due on payment dated `date`. Between bills in another currency the entry also books the difference between the home values the two give up as an exchange gain or loss, which needs the `fx_clearing` and `fx_result` accounts; each line of the entry names its own currency, the payable lines the bills', the tax and exchange lines the books'. Answers, repeats, `?bookOn=` and `?dryRun=true` as `paid-other`: after no answer send it again with the same `id`, for another `id` is another set-off. A malformed body is 400 `bad_request`. 400 `refused` with `not_owed` (nothing is owed back on `from`), `paid_already`, `outstanding`, `unknown_document` (`from` is this bill or no approved bill), `other_supplier`, `no_role`, `not-built` (bills in two different currencies, or a foreign bill that holds no value in the books' currency), `bad_date` or another code in the details; 409 `conflict` with `entry_refused` when the ledger refused one of the two bills; 404 for no such bill. Undone with the `paid-other` undo of either bill and the `id` of the set-off, which undoes it on both. In both bills' `payments` it has `from` `other` and `setOff` (`bill`, the other bill's id, and `number`), below zero on the credited one. |
| `POST /api/purchases/bills/{id}/paid-other/{payment}/undo` | Needs what undoing a coding needs. The `undo_payment` action of a payment on a bill whose `from` is `other`. Reverses the payment or set-off with this `id`, and the bill is owing again once the books have the reversal. Refused with `not_booked` while the books have not answered for the payment, and with `written_off` while its tax is written off: the `value` in the details is the `id` of the write-off to undo first. Refused with `credit_adjusted` once a supplier's credit note has changed the GST of this payment or moved money of it to another line: the `value` is the `id` of the credit note to undo first. Where more than one changed it, the newest is named, and the next one once that is undone. Such a payment has `adjustedBy` (the credit note's `id` and `number`) in the bill's `payments`, and the `actions` of the bill leave out `undo_payment` when no payment can be undone for that reason or for a write-off. Refused with 400 `refused`, whose detail has the code `conflicted`, when the ledger holds another entry under the key of its reversal; sending it again does not help. Sent again, it changes nothing. `?bookOn=` as above. |
| `POST /api/purchases/bills/{id}/write-off` | Owner only. Gives up claiming the tax of one payment of a bill entered here, while its supply information is not held. JSON `id` (a new UUID), `due` (the `id` of the item among `unclaimed` in a return preview) and `reason` (one line of 1 to 500 characters). Answers `{ "id" }`. Books debit the account of the bill line and credit the tax account, dated today, and the item leaves the returns. `?bookOn=` as for paid-other when today is locked. Refused with `not_booked` while the books have not answered for the undo of an earlier write-off of the item. Refused with `claimed` when a recorded return holds the tax, which is a matter for an amendment, and with `held_already` when the supply information is held. While it stands, undoing that payment or coding is refused with `written_off`, naming the write-off, and so the bill cannot be voided. It is also refused with `not-built` when `{id}` is a sales invoice, `no_tax` when that item has none to claim or its payment is undone, `written_off` when the tax is written off already (the `value` in the details is the `id` of that write-off), `not_booked` while the books have not answered for the payment (send it again later), `no_role` when no account has the role tax, and `period_locked` or `book_on` over the day. Sent again with the same content it books nothing more; other content, or a write-off since undone or refused by the books, is answered 409 `write_off_exists`: use a new `id`. A `due` that is not one of this bill is 404; the other refusals are 400 `refused` with the code in the details. |
| `POST /api/purchases/bills/{id}/write-off/{writeOff}/undo` | Owner only. Reverses the write-off, answers `{ "id" }` of it, and the tax waits for supply information again once the books have the reversal; until then the write-off still stands. A write-off that is not one of this bill is 404. Refused with `not_booked` while the books have not answered for it, and with 400 `refused`, whose detail has the code `conflicted`, when the ledger holds another entry under the key of its reversal: the write-off then still stands and still holds its payment, and sending it again does not help. Sent again, or sent for a write-off the ledger refused, it changes nothing. `?bookOn=` as above; without it a locked day is refused with `period_locked`. |
| `POST /api/purchases/bills/{id}/void` | Owner only. `reason`: 1 to 500 characters. Books the reversal of an approved bill on the bill's date and frees the supplier's number. Sent again, it changes nothing and the first reason stays, unless the books refused the reversal: then it is booked again. If the bill's date is in a locked period (the ledger is asked before anything is written; when it does not answer, the books' refusal of the reversal says so afterwards), `bookOn` names the first open day, the day after the lock; the reversal is booked on it and stands for the bill's date ([ADR 0020](../adr/0020-booking-on-the-first-open-day.md)). Answers `{}` once the bill is voided here; the books have the reversal only when `voided.booking` says `booked`. A call that failed without a refusal is safe to send again, as is `unavailable`, which `bookOn` gets while the ledger does not answer. Refused (400 `refused`, the reason in `details`) with `bill_paid` while a payment is recorded on it (undo that first), `bill_credited` when a supplier's credit note is recorded on it, `period_locked` when `bookOn` is needed (`value` in `details` is the first open day), `book_on` when `bookOn` is named although none is needed, or is not that first open day (once a reversal waits or is booked, `bookOn` is ignored), `not_booked` while the books have not answered for the bill (the one worth sending again as it is), `conflicted` while they hold another entry for it, and `open_item` for an open item. |
| `POST /api/sales/invoices/{id}/credits` | A [credit note](../guide/credit-notes.md). JSON `id`, `number`, `date`, `reason` and `lines`, each with `line` and `gross`. Needs `sales.credits.write`, which the owner holds. Answers the invoice as `GET` does, and the same when sent again. 409 `conflict` with `credit_exists`, `credit_number`, `not_booked` while the books have not answered for a payment, or `entry_refused` when the books do not hold the invoice, in `error.details`, 400 `refused` for the other refusals, 404 for no such invoice. `?bookOn=` names the first open day when `date` is in a locked period, as for journals; without it that is refused with `period_locked`, and with another day, or for a date that is not locked, with `book_on`. A repeat of a saved credit note changes nothing, whatever `bookOn` says. When the ledger's lock cannot be read and no `bookOn` is sent, the ledger judges a date after the closed books when it gets the entry, so `booked` says whether it was booked. A credit note on an invoice in another currency may also take back money already paid. What is then owed back is refunded by coding money out of a bank account of that currency to the invoice, with [the bank line routes](routes-accounts-and-bank.md). |
| `POST /api/sales/invoices/{id}/credits/plan` | JSON `date` and `lines` as above; says what the credit note would book and writes nothing. Needs `sales.credits.write`. 200 `{ entries: [{ account: { code, name }, side, amount }], gross, tax }`, `side` `debit` or `credit`. The same refusals as booking it, except those of `number` and `id`; what the ledger answers to the booked note is not foreseen. Each `amount` is `{ amount, currency }`; for an invoice in another currency the sales and GST lines are in the books' currency at the invoice's rate, and `gross` and `tax` in the invoice's. `warnings`: each with `code`, `value` and `message`; `likely_credit` names in `value` a credit note of this invoice with the same lines and amounts. When `date` is in a locked period, `moved` with `bookedOn` and, when a result counts in another financial year, `years`; booking then needs `?bookOn=` with `moved.bookedOn`. `closing`, only for a credit that leaves nothing owed where the GST counted differs from [what the document keeps](../guide/credit-notes.md#when-the-credit-leaves-nothing-owed): `tax` (in the books' currency, the change in the GST counted: positive is more GST on sales, or on a supplier's bill more GST claimed), `box` (false when no amount on the return changes) and, when there is a GST period, `periodEnd`, that of the credit note's day (a supplier's: `received`, when given), and `filed`, true when that return is recorded so the difference goes in a later one. A booked credit note in `credits` of the document that did so has `closing` with `tax` and `box`, others have no `closing`, and the GST account check lists those with `box` false in `closingRounding`, each with the document's `id`, `kind`, `number`, the `credit` number, `date` and `amount`, positive when it adds to the tax to pay. |
| `POST /api/sales/invoices/{id}/bad-debts` | Writes off all or part of what is still owed on a sales invoice as a bad debt. JSON `id` (a new UUID), `date`, `account` (the code of an expense account in use), `amount`, a string of at most 15 digits in minor units without a leading zero, and `reason` (one line of 1 to 500 characters). All five are required; a body of another shape is 400 `bad_request`. `credited` counts what is written off. Needs `sales.credits.write`. Answers the invoice as `GET` does, and the same when sent again, so a call that failed without a refusal is safe to send again with the same `id`. `?bookOn=` as for a credit note. It is in the invoice's `credits` with `kind: "bad_debt"` and the text `bad debt` as its `number`, and is undone with the credit note undo route. On the invoice basis the GST of the written-off part is claimed in the return of its day; on the payments basis none was counted, so none is claimed. 409 `conflict` with `write_off_exists` or `not_booked`; 400 `refused` with `write_off_date`, `write_off_amount`, `write_off_account` or `not-built` (an invoice in another currency, or with a line credited for more than was unpaid on it) in the details; 404 for no such invoice. |
| `POST /api/sales/invoices/{id}/bad-debts/plan` | JSON `date`, `account` (the same code as above) and, unless all that is owed is meant, `amount`; says what writing it off would book and writes nothing. Needs `sales.credits.write`. 200 `{ most, entries, gross, tax, gstClaimed }`: `most` is what can be written off, `tax` the GST in `gross`, and `gstClaimed` the GST a return gets back, 0 on the payments basis. `moved` and the refusals as above; a body of another shape is 400 `bad_request`. |
| `POST /api/purchases/bills/{id}/credits` | A [supplier's credit note](../guide/credit-notes.md#a-suppliers-credit-note) on a bill approved here or an open item, for what is unpaid or already paid. The body, the answer and `?bookOn=` are those of the sales route, with the bill. `number` is unique per contact of the bill, ignoring case and spaces. `received`, a date from `date` to today, is the day a credit note that arrived later than its date came in: it is booked on that day (`?bookOn=` answers for it when that day is locked), and tax given back or moved falls due then. Without it, it is `date`. Paid money credited on tax not claimed yet for want of a tax invoice lessens what a later return claims with that payment. A sales credit note takes none, refused with `received_date`. The bill's `credits` name `received` when it differs from `date`. Needs `purchases.credits.write`, which the owner holds. 409 `conflict` with `credit_exists`, `credit_number`, `not_booked` while the books have not answered for a payment of the bill and the credit would adjust or move claimed tax (try again), or `entry_refused` (the ledger refused the bill or holds something else for it; one still waiting to be booked is taken), in `error.details`, 400 `refused` for the other refusals, among them `credit_amount` for more than a line holds, `credit_discount` for more than a discount leaves on a line, `not-built` for crediting paid money on a line whose tax is written off (undo the write-off first) or for a credit that would leave nothing owed on a bill whose GST counted from its issue, with other purchases or tax due than it keeps, `gst_differs` when the tax counted and kept are apart by more than rounding, `credit_opening` for more than was unpaid at the opening day on an [open item](open-items.md) (`error.details` names the line, and the most it still takes in minor units), 404 for no such bill. `line` is counted from 1 and `gross` is a string of digits in minor units. A call that failed without a refusal is safe to send again with the same `id`. |
| `POST /api/purchases/bills/{id}/credits/plan` | As the sales plan route, for a supplier's credit note; it takes `received` too, as booking does. Needs `purchases.credits.write`. |
| `POST /api/sales/invoices/{id}/credits/{credit}/undo`, `POST /api/purchases/bills/{id}/credits/{credit}/undo` | Undoes the credit note with this `id`, entered by mistake, by reversing its entry. Needs what writing that credit note needs. Answers `{ "id" }`; sent again, it changes nothing. `?bookOn=` as for paid-other. The credit note stops counting, and leaves `credits`, once the books have the reversal; reports as at an earlier day still count it, and it stays in `history`. Until then a bill takes no coding, set-off or payment, and a refund through a gateway on an invoice is refused with `not_booked`. 400 `refused` with `later_credit` (undo that one first: the detail's `value` is its `id`), `refunded` (money was refunded or set off since), `paid_since` (the credit note moved GST and a payment came after it), `not_booked` while the books have not answered for it (try again), `written_off`, `conflicted` or `period_locked` and `book_on` in the details; 404 for no such credit note. |
| `POST /api/sales/invoices/{id}/held-uses` | [Money held for the customer](bank-accounts-and-coding.md#money-held-for-customers) used on an invoice made here. JSON `id` (a new UUID), `date` (not before the money was received or the invoice dated), `from` and `part` (both as listed in `held` on the invoice; `part` is a whole number from 1 to 999) and `amount`, a string of at most 15 digits without a leading zero, in minor units of the invoice's currency. Needs `sales.credits.write`. Answers `{ "id" }`; repeats, `?bookOn=` and `?dryRun=true` as `paid-other`, except that in the preview the `row` of the deposit's GST coming back, the one with amounts below zero, is the `part` of the money used, not a line of the invoice. A body of another shape is 400 `bad_request`. 409 `conflict` with `not_booked` (the money or the invoice is not in the books yet: try again), `payment_exists` (the `id` is taken: use a new one) or `entry_refused`; 400 `refused` with `unknown_held`, `other_customer`, `outstanding` (more than is left, or than is owing), `paid_already`, `bad_date`, `not-registered`, `no_role` or `not-built` (another currency, or an invoice a billing system sent) in the details; 404 for no such invoice. Undone with the refund undo below. |
| `POST /api/sales/invoices/{id}/refunds` | Money [paid back through a gateway](../guide/credit-notes.md#money-paid-back-through-a-payment-gateway). JSON `id` (a new UUID), `date`, `account` (the code of a gateway clearing account) and `amount`, a string of digits in the minor units of the invoice's currency, not more than the invoice owes back. Needs `sales.credits.write`. Books debit receivable, credit that account, and takes back the tax that was due on the money, dated `date`. For an invoice in another currency, [see below](#a-refund-through-a-gateway). Answers, repeats, `?bookOn=` and `?dryRun=true` as `paid-other`; the preview also has `warnings` when there is something to check. 400 `refused` with `no_rate`, `no_role`, `too_large` (the value in the books' currency), `not_owed`, `outstanding` (more than is owed back), `unknown_account`, `account`, `bad_date` or another code in the details; 404 for no such invoice. |
| `POST /api/sales/invoices/{id}/refunds/{payment}/undo` | Needs what undoing a coding needs. The `undo_payment` action of a refund on a sales invoice. As the `paid-other` undo. |
| `POST`, `GET /api/sales/invoices/{id}/files`, `POST .../files/{file}/remove`, and the same under `/api/purchases/bills/{id}` | The files on an invoice or a bill, as [on a bank line](routes-accounts-and-bank.md#accounts-opening-balances-and-bank-lines-in-the-browser-interface), the upload's answer with its `on` included. |
| `GET`, `POST /api/purchases/repeats` | Repeating bills, which make draft bills and approve nothing. `GET` answers all as `repeats`, oldest first, stopped ones too. `POST` stores one: JSON `id`, a new UUID of the sender's, `supplier`, `currency`, `lines` as on a draft and at least one, `day` (1 to 31), `everyMonths` (1 to 120) and `first`, a date; may also have `last`, a date not before `first`, `dueDays` (0 to 365), `reference` and `note`, each of which may be `null`. Answers it with `revision` and `stopped`; the same when sent again unchanged. Refused (400 `refused`) with `repeat_past` when `first` is past and drafts are due already, until `past` is `true`, and `repeat_too_far` above 60 drafts; `value` is the number of drafts; and with `no_books` (409 `conflict`, in `error.details`) before there are books. 409 for an `id` that is taken otherwise or a stopped one. |
| `POST /api/purchases/repeats/{id}` | The whole repeating bill again, with the `revision` that was read and without `past`. The drafts already due are made first and the change applies from this month. 409 when somebody changed it meanwhile, it was stopped or there is none of that `id`: list to see which. |
| `POST /api/purchases/repeats/{id}/stop` | An empty JSON object. No more drafts are made and those made stay. The same when sent again, 404 for an unknown `id`. |
| `GET /api/sales/invoice-settings` | What the business's invoices say and how they are numbered: `addressLines`, `email`, `phone`, `website`, `prefix` of the invoice number and `dueDays`, the usual days until due, kept for the invoice form: a draft made through these routes gets no due date from it. Before any are saved: empty, `INV-` and 14. Needs `sales.invoices.settings.read`, which the owner holds. |
| `POST /api/sales/invoice-settings` | All six again. `addressLines`: at most 6 as sent, of 200 characters each, empty ones then left out; `email` 254, `phone` 50 and `website` 200 characters, one line each and empty for none, and an `email` that is not empty needs one `@` with something on both sides and no spaces (code `email_form`), a stored one included when it is sent again, so send a corrected or empty one; `prefix`: up to 20 letters, digits, dots, slashes or hyphens, empty for a number with none; `dueDays`: a whole number from 0 to 365. 400 `refused` with the code of the first that is wrong. Answers what is stored, the same when sent again; there is no revision, so the last save wins. A new `prefix` is used from the next approval, and the count goes on. A system that sends invoices with `INV-` numbers needs another prefix here. There is no field for a GST number or a bank account. Needs `sales.invoices.settings.update`, which the owner holds. |
| `POST /api/sales/drafts` | Makes a draft invoice, which has no number and posts nothing. JSON `id`, a new UUID of the sender's, and any of `customer` (at most 200 characters), `date` and `dueDate` (`YYYY-MM-DD`), `currency` (a code in capitals), `reference` (100), `note` (500) and `lines`, up to 100, each with any of `description` (500), `account` (32), `amount` and `tax`, in minor units as strings, and `taxCode` (small letters and `_`, at most 40). A line may also have `taxReason` (the shape of `taxCode`), which is left out when there is none. To be approved, a `zero_sale` line needs one of `exported_goods`, `service_to_non_resident`, `going_concern` or `land`, and no other line may have one; while the business is not registered for GST a reason is refused as `not-registered`, like a code. Any other field left out is `null`, and `lines` left out is none. A line's `amount` includes its `tax`: it is the gross, not the net. Answers the draft with its `revision`. Sent again unchanged it answers the same while the draft is as it was made; 409 once it was changed or discarded, and for an `id` that is taken otherwise; `GET` the draft to tell which: 404 when it is discarded or not yours. 400 for a field of another shape. The browser's invoice form uses these routes. |
| `GET /api/sales/drafts`, `GET /api/sales/drafts/{id}` | The drafts neither discarded nor approved, newest made first and up to 100 a page, as `drafts` and `next`; `after`: the `next` of the page before; an `after` that is no draft of the business answers an empty page, and one that is no UUID 400. One draft by its `id`, 404 once it is discarded or approved. Needs `sales.read`. |
| `POST /api/sales/drafts/{id}` | The whole draft again, with the `revision` that was read; an `id` in the body is not read, and lines left out are removed. 409 when somebody changed it meanwhile and what is sent differs: `GET` it and send again. What is already stored is answered as it is. 404 once it is discarded or approved, 400 without a whole-number `revision`. |
| `POST /api/sales/drafts/{id}/discard` | An empty JSON object. The draft is kept, hidden and not changed again. 404 also when sent again, and for an approved draft. |
| `POST /api/sales/drafts/{id}/approve/plan` | JSON `revision`; says what approving would book and writes nothing. 200 `{number, date, dueDate, total, rate, contact, entry, tax, warnings}`, and `moved`, as for a draft bill: `number` is the one it would get now. `warnings` has one `likely_invoice` for each invoice of the customer for the same amount dated within 7 days, the first 20, `value` its id and `on` its date. A warning stops nothing. Refused, not found or changed exactly as approving is; an approved draft counts as changed. Needs `sales.drafts.approve`. |
| `POST /api/sales/drafts/{id}/approve` | JSON `revision`, the one that was read. An invoice large enough to show the customer's address or email also takes `buyer`, `{email, addressLines}` (both optional): saved on the customer when they have neither, on the contact approving creates or on the existing one, and otherwise not saved, though it is checked whenever it is given. An email is one `@` with something on both sides and no spaces (`email_form`), an address up to six lines of 200 characters (`address_lines`). With neither, and for a contact another system sends that has none (`value` `from_sender`), the refusal is `buyer_contact`. The plan route takes `buyer` too. The draft becomes an invoice of the same `id` with the next number, the `prefix` of `GET /api/sales/invoice-settings` and a count, `INV-0001` first before any are saved, taken with the approval, so a refused one leaves no gap; a number another invoice has or had, a removed one too, is passed over. It is posted to the ledger on its date: the total to receivable, each line's amount without GST to its account, the GST to the account of role `tax_pending`. A draft with `currency` `USD` or `EUR` is owed in that currency and booked in the books' currency at [the rate](bank-accounts-and-coding.md#exchange-rates) of its date, or the latest of the days before that the server [is set to look back](database-and-settings.md), 4 unless changed (the plan's `rate` is `{quoted, quote, date, source}`, `quote` being `home_per_foreign` or `foreign_per_home`, and `null` for the books' currency), through the account of role `fx_clearing`: income and GST are in the books' currency, as are the limits for showing the customer's address and for a sale too large to be taxed here. Its GST stays at that rate whatever rate a payment gets. It is paid from a bank line, not with money dated before the invoice date (`not-built`). Without a rate it is refused with `no_rate` until a rate for that day [is added](bank-accounts-and-coding.md#exchange-rates), with a value too large in the books' currency with `too_large`, in any other currency with `not-built`. The plan's `total` and `tax` rows are in the draft's currency; the lines of `entry` each name their own. When the date is in a locked period it needs `bookOn` in the same JSON, the first open day (`YYYY-MM-DD`); without it 400 `refused` with the detail `period_locked`, its `value` that day. For any other date leave `bookOn` out: 400 `refused` with `book_on`. The ledger is asked for its lock: when it does not answer, a call with `bookOn` answers 503 `unavailable` and may be sent again, and one without it goes by the lock already known, so the books' refusal of the entry says so afterwards. A `revision` that is not a whole number is 400 `bad_request`. A `zero_sale` line without a `taxReason` is refused with `tax-reason`, as is a reason on any other line. Answers `id` and `number`, and the same when sent again. 400 `refused` with what is missing or wrong, among it `customer`, `buyer_contact` (a tax invoice above the amount in the law shows the customer's address or email: add one to the contact) and `no_chart` (the chart lacks the account of role `receivable` or `tax_pending`). The codes are `invoiceApprovalRefusals` in `libs/api`. 409 when the draft was changed meanwhile or, with the detail `no_books`, before there are books, 404 for an unknown or discarded draft. An approved invoice is not printed or sent yet and can be voided (below); one the ledger refuses to post stays, listed by `GET /api/postings/refused` and can be booked again from there; `booking.state` of `GET /api/sales/invoices/{id}` says whether it is in the books. Needs `sales.drafts.approve`, which the owner holds. |
| `GET /api/sales/invoices/{id}` of a typed invoice | Also `raisedHere: true` when the invoice was approved here, voided since or not, and whether or not the books took its entry. The field is left out otherwise. |
| `GET /api/sales/invoices/{id}` and `GET /api/purchases/bills/{id}` of a document loaded with the opening balances | Also `carriedIn`, with `kept`: `null` when it can be removed, on Settings, Unpaid invoices and bills or with `open-items remove`; `paid` when a payment keeps it, or `credited` when only a credit note does. The field is left out otherwise, and also for an opening invoice that your billing system has sent since: it then counts as sent, and stays. |
| `POST /api/sales/invoices/{id}/void` | `reason` and `bookOn`, as for `POST /api/purchases/bills/{id}/void`, and the same answers, with `invoice_paid`, `invoice_credited` and `open_item` (the invoice was not raised here, such as one from the billing system or an opening item). Voids an approved typed invoice and books the reversal of its entry; its number is not used again. Needs `sales.invoices.void`, which the owner holds. |
| `POST /api/purchases/drafts` | Makes a draft bill, which posts nothing. JSON `id`, a new UUID of the sender's, and any of `supplier`, `number`, `date`, `dueDate`, `currency`, `reference`, `note` and `lines`, up to 100, each with any of `description`, `account`, `amount` and `tax`, in minor units as strings, and `taxCode`. A line's `amount` includes its `tax`: it is the gross, not the net. Answers the draft with its `revision`. Sent again unchanged it answers the same until the draft is discarded or approved. 409 then, and for an `id` that is taken otherwise. |
| `GET /api/purchases/drafts`, `GET /api/purchases/drafts/{id}` | The drafts neither discarded nor approved, newest made first and up to 100 a page; `after`: the `next` of the page before. Each draft in the list also has `file`, the name of the file that was attached to it first and is still there, or null when it has none or without `files.read`. One draft by its `id`, with `repeated`, which says whether a repeating bill made it; 404 once it is discarded or approved. |
| `POST /api/purchases/drafts/{id}` | The whole draft again, with the `revision` that was read. 409 when somebody changed it meanwhile, 404 once it is discarded or approved. |
| `POST /api/purchases/drafts/{id}/discard` | An empty JSON object. The draft is kept, hidden and not changed again. 404 also on a repeat and for an approved draft. |
| `GET /api/purchases/receipts` | The waiting receipts: drafts with exactly one file that nobody has written on and no repeating bill made, newest first and up to 100, each with `draft`, `file`, `name` and `type` (of its file) and `addedAt`; `more` is true when there are others. Needs `files.read` and `purchases.read`. |
| `POST /api/purchases/drafts/{id}/approve/plan` | JSON `revision` and, for a bill with tax, `supplyInfo`, as approving takes them; says what approving would book and writes nothing. 200 `{date, dueDate, total, rate, contact, entry, tax, warnings}`: `entry` is the debits and credits by account code, `tax` the lines with a tax code, each with its `row` in the draft counted from 1, `rate` the exchange rate of a bill in EUR or USD and null for one in NZD (`total` and `tax` are in the bill's currency, each line of `entry` in its own), `contact.id` null when approving would create the contact, and `warnings` the reasons the bill looks entered twice (the first 20; a `likely_bill` for a bill with no number also has `on`, that bill's date), with which approving needs `anyway`. Refused, not found or changed exactly as approving is; a draft already approved counts as changed. Needs `purchases.drafts.approve`. When the bill's date is in a locked period, the answer also has `moved`: `bookedOn`, the first open day, and, for a bill with income or expense whose date is in another financial year than that day, `years`, the last day of the year it counts in (`counts`) and of the year its date is in (`not`). When a line has GST and the GST return of the bill's date is recorded as filed, `moved` also has `gst`: `periodEnd`, with `filed` and `whenPaid` both `true`: that return does not change, and the GST counts when money is paid. |
| `POST /api/purchases/drafts/{id}/approve` | JSON `revision`, the one that was read, and for a bill with tax `supplyInfo`, `held` or `not_held`. The draft needs no `number`, and no approval is refused with the detail `number`: when the draft's is left out, `null` or blank, the bill's is empty, and such a bill is never `bill_exists` by its number. The draft becomes a bill of the same `id` and is posted to the ledger on its date, and its files move with it. When that date is in a locked period, it is approved only with `bookOn` in the same JSON, the first open day (without it 400 `refused` with the detail `period_locked`, its `value` that day; with another day the detail is `book_on`, its `value` the first open day, and so it is, without a `value`, for a date that is not locked; with one while the ledger does not answer, 503 and nothing is written): the bill keeps its date, for GST and the exchange rate too, and only the ledger entry is dated `bookOn` ([ADR 0020](../adr/0020-booking-on-the-first-open-day.md)). When the ledger's lock cannot be read and no `bookOn` is sent, a bill dated after the closed books is approved on its date and the ledger judges it, so `booking` in the bill's details says whether it was booked; the dry run then answers without `moved`. What is owed and the GST account check of an earlier date leave it out and list it under `bookedLater`. The ledger answers later: `booking` in the bill's details says how. Needs `purchases.drafts.approve`, which the owner holds. Answers `id`, and the same when sent again, whatever `supplyInfo` then says. Refused with what is missing or wrong. Refused with one `likely_coded` for each bank line dated from 14 days before to 90 days after the bill date whose coding bought the same amount with a tax code, in one part or all together, and one `likely_bill` for each other bill of the supplier for the same amount; `value` is the id of the line or bill, a `likely_bill` for a bill with no number also has `on`, that bill's date, and only the first 20 are listed. Send `anyway`, a note of one line and at most 500 characters saying why it is not the same cost, to approve it nevertheless. The note is kept only when something matched. A bill in EUR or USD is booked at the [rate](bank-accounts-and-coding.md#exchange-rates) of its bill date and keeps the NZD value of its lines and tax; refused with `no_rate`, its `value` the currency, when there is none that recent, with `no_role` when there is a rate but no account has the role `fx_clearing`, and with `too_large` when the NZD value is too large. It is [paid from a bank line](bank-accounts-and-coding.md#paying-a-document-in-eur-or-usd). 409 when the draft was changed meanwhile or `bill_exists`: the supplier, by name or contact, has a bill of that number, or the `id` is taken by another document, 404 for an unknown or discarded draft. A bill is not removed as an open item, and one the ledger refuses to post stays, listed as refused. A line on an account [not in use](../guide/chart-of-accounts.md#stop-using-an-account) is refused with the detail `account_stopped`. |
| `POST /api/purchases/bills/{id}/number` | JSON `number`, one line of at most 50 characters, spaces around it dropped. Gives an approved bill with no number that number, once, and changes nothing else; nothing is booked and the bill's history says who added it. Needs `purchases.drafts.approve`. 200 `{}`, and the same when the bill has that number already, so a lost answer is safe to send again. 409 `conflict` with `bill_exists` when another bill of the supplier, by name or contact, has the number, 400 `refused` with `numbered` when the bill has another number already, 400 `bad_request` for no number or one of the wrong shape, 404 for no such bill or a voided one. |
| `POST`, `GET /api/purchases/drafts/{id}/files`, `POST .../files/{file}/remove` | The files on a draft, as [on a bank line](routes-accounts-and-bank.md#accounts-opening-balances-and-bank-lines-in-the-browser-interface), the upload's answer with its `on` included. |

Reading on the sales routes needs `sales.read` and on the purchase routes
`purchases.read`, which the owner holds; without it the answer is 403. The `POST`
routes of draft invoices need `sales.drafts.write`, except `approve` and its
plan, which need `sales.drafts.approve`. Those of draft bills and of
repeating bills need `purchases.drafts.write`, except `approve`, which needs
`purchases.drafts.approve`. The owner holds all of these. Listing the
files of an invoice or a bill needs `files.read` instead, adding one
`documents.files.add` and removing one `documents.files.remove`, all the owner's.
`owing` is `total` less `credited` and `paid`, below zero when more than the total was paid. `unheld: true` is on an invoice or
bill whose own entry the books did not take: `total` is not counted, so `owing`
is 0 less `credited` and `paid`. `voidRefused: true` is on a voided bill or typed invoice whose reversal the
books refused: it is still listed, and still owing. `isVoid: true` is on any
other voided bill or typed invoice: listed only with `show=all`, `owing` 0.
Each is absent otherwise. A list refuses a `before`
that does not read as a `next`, a `show` it does not know and a `search` that is
too long or holds a control character with `bad_request` (400); the `next` of one list
means nothing to the other. One request looks through at most
1,000 invoices or bills, paid ones too, so a page can hold fewer than 100, even
none, and still have a `next`: the list ends where `next` is `null`. An id that is no invoice, or no
bill, of the business answers `not_found` (404). `decimals` is `null` for a
currency these books do not know. `payments` come oldest first; a bank coding
the ledger refused is not among them.

Paid and owing mean what they mean in the report of what is owed, without a
date: a payment on its way to the ledger counts as paid, one that is not booked
or was reversed does not.

## Closing the books

An owner closes the books through a day that is over, and can open them again.
What is dated on or before that day is then [refused or booked on the first open
day](journals.md#in-a-locked-period). It is accounting's own close: the ledger is
not asked and its lock is not set ([ADR 0021](../adr/0021-closing-a-period.md)).
No command, assistant or plugin closes or reopens.

| Route | What it does |
|---|---|
| `GET /api/books/closes` | `closedThrough` (`null` when nothing is closed), `offer`, the end of the latest GST period recorded as filed that is over and not yet closed, or `null`, and `history`, the latest 100 changes, the newest first: `from`, `to`, `by` and `at`; `from` or `to` is `null` where nothing was closed. Needs `books.closes.read`. |
| `POST /api/books/closes/plan` | JSON `through`; writes nothing. `pending`, how many bookings dated on or before it still wait for the ledger, which refuses the close; and what only warns: `lines` (bank lines not coded or excluded) with `lineCount`, `drafts` (draft bills dated on or before it) with `draftCount`, and `unfiled` (GST periods ending on or before it that are not recorded as filed), each with `start` and `end`. `lines` and `drafts` list the oldest 100: a line has `id`, `bankAccount`, `date`, `amount` (minor units, a string), `currency` and `description`, a draft `id`, `supplier`, `number` (either may be `null`) and `date`. Refused with `close_not_past` for today or later. Needs `books.close`. |
| `POST /api/books/closes` | JSON `through` and a fresh authenticator `code`. Answers `closedThrough`, and the same, with another code, when the books are already closed through that day. A code works once, so after a lost answer read `GET /api/books/closes`. Refused (400 `refused`, the code in `error.details`) with `close_pending`, `value` the count, `close_not_past` for today or later, and `close_not_later` for a day before the one closed, `value` that day. Needs `books.close`. |
| `POST /api/books/closes/reopen` | JSON `through`, an earlier day or `null` to leave nothing closed, and a fresh `code`. Answers `closedThrough`. Refused with `close_not_earlier` for a later day, `value` the day closed. Needs `books.close`. |

A code is refused as for [journals](journals.md): `code_wrong`, `code_wait`,
`not_enrolled` or `authenticator_not_set_up`. A code is checked first, so it is
used up also when the close or reopening is then refused.

## Contacts in the browser interface

| Route | Takes and answers |
| --- | --- |
| `GET /api/contacts` | By name, up to 100 a page. `search`: part of a name, up to 200 characters, ignoring case, spaces at the ends and repeated spaces; `after`: the `next` of the page before (renaming that contact between two pages moves the position). Answers `contacts`, each with `id`, `name`, `email` and `fromSender` (another system sends it), and `next`: what to pass as `after`, `null` on the last page. |
| `GET /api/contacts/{id}` | Also `country`, `addressLines`, `taxNumber`, `changedAt`, and `sales` and `purchases`: the open invoices and bills of this contact, as the lists of sales and purchases give them, newest first. A request answers at most 1,000 of both kinds together; `more` says there are older open ones. |
| `POST /api/contacts` | JSON `name` (1 to 200 characters, stored with outer spaces cut and runs of spaces made one) and any of `email` (up to 254), `country` (two capital letters, or empty), `addressLines` (up to six, 200 each) and `taxNumber` (up to 30). Answers `id`. 409 `contact_exists` when a contact has the name, with its `id` as `value`; a request repeated after a lost answer gets this too. So does a name already made another way, such as by coding a bank line, with other fields or none: read that contact before taking the request as stored. |
| `POST /api/contacts/{id}` | All five fields and `changedAt`, the string exactly as read. 409 `contact_changed` when somebody changed it meanwhile (a change moves `changedAt`: read the contact again before the next one), `contact_exists` for another contact's name, `from_sender` for one another system sends; 404 for an id that is no contact. |

A refusal's `error.code` is `conflict` (409) or `refused` (400). Its own name
(`contact_exists`, `contact_changed`, `from_sender`, `bad_contact`) is the `code`
in `error.details`, beside `value` and `column`. A change that is repeated with
the values already stored answers `id` again, whatever its `changedAt`, unless
another system sends the contact.

The `GET` routes need `contacts.read` and the `POST` routes `contacts.write`,
which the owner holds; without it the answer is 403. A contact's `sales` are
empty without `sales.read`, its `purchases` without `purchases.read`. A refused
field answers 400 `bad_contact` with its name as `column`; a `search` or `after`
or `changedAt` that does not read answers `bad_request`, and an `after` that is
no contact gives an empty page.

A document keeps the name written on it and its contact, so a renamed contact
keeps its documents. A sent invoice takes its sender's contact; an imported
open item takes the contact of its name, made if there is none, and a bill
draft notes an existing one. An approved draft's bill takes the draft's
contact, or else the contact of its name, made if there is none. A supplier's
bill number is refused a second time under an earlier or a later name of the
same contact. Of two contacts with one name, one that no other system sends is
taken. The upgrade that brought this linked the documents already there the
same way and added the missing contacts.

## Reports in the browser interface

`serve` needs the ledger settings and `ledger.read` for them. Without them it
answers 503 `reports_not_set_up`, and 503 `unavailable` when the ledger takes too
long.

| Route | Takes |
|---|---|
| `GET /api/reports/trial-balance` | `date`. |
| `GET /api/reports/account-lines` | `code`, `from`, `to` (under ten years apart); `page`, the `next` of the answer before. A line of a coded bank line has its `contact` (the name as booked) and `note`, otherwise `null`. |
| `GET /api/reports/profit-and-loss` | `from`, `to` (under ten years apart); `compare=true` or `false` for the same range a year earlier (an end on the last day of a month stays the last day; a start keeps its day, 29 February becoming the 28th); `byMonth=true` for month columns. Answers `uncoded`, the number of bank lines dated from `from` to `to`, on accounts in any currency, that are not coded: held lines and lines whose coding was taken back count, lines left out do not; their money is in no figure here. It is 0 when the figures of the period come from an imported file. |
| `GET /api/reports/balance-sheet` | `date`; `compare=true` or `false` for the previous balance date. Answers `uncoded`, counted as for the profit and loss over every line dated up to `date`, and 0 when the figures at `date` come from an imported file. |
| `GET /api/reports/year-end` | `to`, the last day of a financial year; without it, the last year that has ended by today in the books' time zone, or the current year where the opening balances are dated on that year's last day or later. The answer's `to` says which: send it to read the same year again. Any other day is refused as `not_year_end`, with the year's last day in `value`. `look` lists what to check: `opened_in_year` and `opened_with_figures` (the second where the opening balances hold income or expenses) both carry `day`, the first day of the books (`YYYY-MM-DD`); `not_depreciated` names a fixed asset account; `uncoded` carries `lines`, the number of bank lines dated up to the year end that are not coded, counted as for the balance sheet, and is left out when there are none; a foreign balance with no closing value is `no_closing_value`, with `why`, once the year is over, and `closing_value_later` until then. A box that is typed by hand has `typed` (54, 56 and 57 only when the books do not fill them), and `typed` on the answer lists the lines (`id`, `box`, `label`, `amount`, and for box 26 `account` with `code` and `name`). `exceptional` names box 26 and, per account and source box (`code`, `name`, `box`, `amount`), what can still be taken out of it. A box 26 line moves its amount out of the account's box: that box's `accounts` show the part as another row of the same `code`, with a negative amount and the line's label and `(to box 26)` as its `name`. `look` has `exceptional` with the account when a line takes out more than the account now holds, or the account has left boxes 2 to 24 and the line is not counted. Box 27 is box 11 less box 25 plus box 26, and box 29 is `null` until box 28 has a line. A typed box's `accounts` are its lines' labels and amounts, with an empty `code` except in box 26; take ids from `typed`. `kept` holds the year's `versions`, newest first, `final` (the id that counts, or `null`), `changed` (only the boxes whose figure now differs from the one in the `final` version, empty when `final` is `null`: `box`, `name`, `then`, `now` and the `accounts` that moved), `moved` (the boxes of the same shape whose figure is the same but whose accounts differ) and `holding`, the bookings up to that day that are not in the ledger. `…/export` takes the same and answers CSV; with `version`, an id, it answers that version's CSV as it was kept, whatever `to` says, or `no_version`. |
| `POST /api/reports/year-end/lines` | JSON `id` (a new UUID in lower case), `to` (the last day of a financial year), `box`, `label` (up to 100 characters) and `amount`, a string of whole minor units of the books' home currency, of at most 15 digits, and for box 26 alone `account`, an account code; a field that is missing, empty or not a string is 400 `bad_request`. Adds one typed line and answers that line alone (`id`, `box`, `label`, `amount` with its `currency`, and `account` where given); the same request again answers the same line and adds nothing. The boxes that take a line are those the year-end answer marks `typed`; only 28 takes an amount below zero. A box 26 amount is at most what `exceptional` gives for that account. Before set-up it is 409 `conflict` with `no_books`. Refused (400 `refused`, the code in `error.details`) as `id`, `id_used` (the id belongs to another line or a removed one), `box_not_typed`, `label`, `amount`, `negative`, `account` (missing for box 26, or given for another), `over` (more than `exceptional` gives for that account, or an account not in it), `box_filled` (54, 56 or 57 in a year the books fill), `no_balance_date`, `not_year_end` or `too_many_lines` (500 for a year, removed ones counted). Needs `reports.year_end.update`. |
| `POST /api/reports/year-end/lines/remove` | JSON `id`. Answers `changed`, `false` when it was removed already. Refused as `no_line` when the books have no such line. Needs `reports.year_end.update`. |
| `POST /api/reports/year-end/versions` | JSON `id` (a new UUID in lower case), `to` (the last day of a financial year) and optionally `note`, one line of at most 200 characters. Marks the year final: the year-end answer of that moment is kept whole, with each account's report line, and nobody can change it. It is not closing the books: no date is locked and a booking in the year is still taken. Answers the version (`id`, `at`, `by`, `note`, `takenBack`); the same request again answers it and keeps nothing more, so a request that got no answer is safe to send again. An id sent before with another `to` or `note`, or whose version was taken back, is `id_used`; the year-end answer's `kept.versions` shows which. Refused (400 `refused`, the code in `error.details`) as `year_not_ended` (`to` ends a financial year that is not over; `not_year_end` is a `to` that ends none), `no_report_line` (the account codes in the detail's `value`), `unbooked` (a booking up to that day is not in the ledger; `kept.holding` names them), `changed_while_reading`, `too_many_versions` (100 for a year, those taken back included), `id`, `id_used`, `note`, `no_balance_date` or `not_year_end`. Before set-up it is 409 `conflict` with `no_books`. A check that does not agree and every `look` entry but `no_report_line` refuse nothing and are kept with the version. A missing or ill-formed field is a bare 400 `bad_request`. Needs `reports.year_end.finalise`. |
| `POST /api/reports/year-end/versions/take-back` | JSON `id` of a version. Answers `changed`, `false` when it was taken back already. The version stays; the year then counts its latest version not taken back. Refused as `no_version`. Needs `reports.year_end.finalise`. |
| `GET /api/assets` | Nothing. Answers `assets`, the fixed asset register without removed ones, oldest bought first. Each has the fields of `POST /api/assets` in another shape: `account` and `accumulated` as `code` and `name`, amounts as `amount` and `currency`, and `rate` without trailing zeros. Needs `assets.read`. |
| `POST /api/assets` | JSON, every field needed but `accumulated`, which is left out and not `null` when there is none: `id` (a new UUID in lower case), `name` (at most 100 characters and no control characters, not empty once surrounding spaces are cut off), `account` and `accumulated` (codes of asset accounts in use, with no role and no bank account), `building` (true or false), `bought`, `available` (dates as `YYYY-MM-DD`), `cost` (minor units as a string, without GST if registered, always in the books' home currency), `method` (`diminishing_value` or `straight_line`), `rate` (a percentage from 0 to 100 with at most two decimals, as a string) and `start`: `claimBoost` (true or false) for a new asset, or `at` (a financial year end), `taxValue` and `boostToDate` (minor units as strings) for one brought over. Answers the asset, as in the list. The same request again answers the same asset. A missing or mistyped field is a 400 `bad_request`. Refused by name in `error.details`, 400 `refused` but for `no_books` (409 `conflict`, before there are books): `id`, `name`, `method`, `id_used` (the id was sent with other values, or its asset was removed since, so ask a person before sending it under a new id), `account_unfit`, `no_balance_date`, `not_a_year_end`, `invalid_date`, `available_before_bought`, `same_account`, `invalid_amount`, `invalid_rate`, `boost_too_early` (Investment Boost claimed on an asset available before it began), `available_after_register` (brought over at a year end before it was available), `too_many_assets` (2000, removed ones counted) and `no_books`. Needs `assets.update`. |
| `POST /api/assets/import?dryRun=true\|false` | A UTF-8 CSV sent as `text/csv`, to bring assets over from another system. The first row is exactly `name,account,accumulated,building,bought,available,cost,method,rate,at,tax_value,boost_to_date`, and each row after it is one asset, at most 2000 rows and 1 MiB (`too_large`), and within `ACCOUNTING_WEB_CSV_BYTES` (256 KiB unless set), over which the answer is a plain 413. Every asset is one brought over: `at` is the end of a financial year, with `tax_value` and `boost_to_date` as they stood then; an asset not yet depreciated is added with `POST /api/assets`. The other fields mean what they do there, but the amounts are decimal amounts in the books' home currency, which may carry commas between thousands and, in books kept in NZD, `$`, `building` is `yes`, `no` or empty, and `boost_to_date` may be empty for none. Either every row is added or none is. Answers `added`, the number of assets; with `dryRun=true` (`false` when left out) nothing is added and `added` is how many would be. The ids are given by accounting: `GET /api/assets` lists them. Refused rows are named in `error.details` with `row` (the first row of the file is 1) and, where one field is at fault, `column` as the file heads it; the first 20 are given, with `more` counting the rest. The codes are those of `POST /api/assets`, `building` (not `yes`, `no` or empty), `already_registered` (the register has an asset with that name, date bought and cost, compared as written and removed assets aside, so sending a stored file again is refused: after an answer that was lost, read `GET /api/assets`), `listed_twice` (two rows of the file have the same three) and, for the whole file, those of a CSV that cannot be read and `nothing_to_add`. Needs `assets.update`. |
| `POST /api/assets/remove` | JSON `id`. The asset leaves the register and stays in the database. Answers `changed`, `false` when it was removed already. Refused with `no_asset` when the register never had the id. Needs `assets.update`. |
| `POST /api/reports/bank-reconciliation/reconciled` | JSON `account` (the bank account's id), `date`, `statement` (minor units, required: the feed's balance is not filled in) and `books`, the books balance the person was shown, as the report answered it in `books.amount`. Records that the account was reconciled to the statement balance at the end of that day. It closes and locks nothing. Answers `changed`, `false` when the latest record for that day already says the same of the same books and bank lines. Refused (400 `refused`, the code in `error.details`) as `day_not_reached` (the day has not ended), `no_statement`, `books_changed` (`books` is not what the books hold now), `not_all_booked` (a bank line up to that day is uncoded, held, refused or on its way, or an entry differs from its line), `not_explained` or `unbooked`, and as the report itself is: `no_account` and `before_opening` the same way, `no_books` as 409 `conflict` and `too_large` as `too_large`. After a lost answer, a retry refused as `books_changed` does not say whether the first request was stored: read the report's `reconciled`. The bank reconciliation answer's `reconciled` is the latest record on or before its day that is not taken back, with `changed` when the books or the bank lines up to the recorded day are no longer what they were. A missing or ill-formed field is a bare 400 `bad_request`. Needs `reports.bank_reconciliation.record`. |
| `POST /api/reports/bank-reconciliation/reconciled/take-back` | JSON `id` of a record, from the report's `reconciled`. Answers `changed`, `false` when it was taken back already. The record is kept and no longer shown. Refused as `no_record`. Needs `reports.bank_reconciliation.record`. |
| `GET /api/reports/owed` | `date`: what is owed to and by the business, by age. |
| `GET /api/reports/owed/summary` | Nothing: per side and currency, what is owed as of today in the books' time zone and how much is past its due date (a document without one is owed but never past due, though the report by age ages it from its own date). A side needs `sales.read` or `purchases.read`. It needs no ledger settings and has no limit on the number of documents. Before set-up it is refused as `no_books`. |
| `GET /api/reports/party-totals` | Sales by customer and spending by supplier. Needs `reports.party_totals.read`. `from` and `to` together (under ten years apart), or neither for the financial year up to today. Answers `from`, `to`, `yearFrom` (the start of the financial year of `to`, or the opening date when the books started inside it without the profit so far), `currency`, `decimals`, `sales` and `spending`, each with `rows` (`name`, `period` from `from` to `to`, `year` from `yearFrom` to `to`, largest year first, with the row that has no name last) and `total`; each `period` and `year` is `{ amount, currency }`, the amount a string in minor units. A sale is positive as income and a purchase as spending; a credit or refund takes away from it. `sales` is every income account and `spending` every expense account, income tax included, so for the same dates sales less spending is the profit after income tax of the profit and loss. Amounts are as booked, without GST for a registered business. A row's `name` is the contact or the other party of the invoice, bill, credit note or coded bank line behind the entry, and `null` for money with none, such as a journal or a pay run. Names are joined without regard to case and extra spaces, and one of the spellings is shown. The lines are read account by account, not at one moment. Money that is not in the books' currency is not counted, and `unconverted` lists its currencies. Also `unsettled`, `final` and `closedThrough`. Refused as `no_books`, `no_balance_date`, `before_opening`, `opening_split`, `imported_year` when a year taken over from an imported file overlaps the dates, and `too_large` over 250,000 account lines, counted from the earlier of `from` and `yearFrom`. This request and its file take the places of the general ledger download: the server prepares two at once, one for each tenant, and another is refused as `too_many_requests` with `Retry-After`. |
| `GET /api/reports/party-totals/export` | Needs `reports.party_totals.export`. The same as CSV: `side` (`sales`, `spending`, `total: sales` or `total: spending`), `name` (`no name` for none), `currency`, a column for the period headed `<from> to <to>`, one for the year headed `<yearFrom> to <to>`, and `note`. Amounts are in whole units with decimals, not minor units as in the JSON. Counted with the general ledger's file. |
| `GET /api/reports/cash-months` | Cash in and out by month. Needs `reports.cash_months.read`. `from` and `to` together covering at most twelve months, or neither for the financial year up to today. Cash is the accounts behind the bank accounts set up here, credit cards included, those in the books' currency listed in `accounts`; what a card owes counts against it. Answers `from`, `to`, `currency`, `decimals`, `months` (each `from` and `to`), `start` and `end` (cash at the start and end of each month), `opened` (cash brought in by opening balances dated in the month), `between` (what left or reached a cash account in the month for money moved between them: the other side of the accounts with role `transfers`, a movement of the month and not a balance, nil when both sides are dated in it), `exchanged` (what left or reached one for money moved to or from an account in another currency: in an entry that also moves a cash account not in the books' currency, the other side of the accounts with role `fx_clearing` and `fx_result`), `moneyIn` and `moneyOut`, each with `rows` (`code`, `name`, `months`, `total`) and `total` (`months`, `total`), every amount `{ amount, currency }` in minor units as a string. A row is the account on the other side of an entry that moved cash: a coded bank line shows its income or expense account and its GST account, a paid invoice or bill shows receivables or payables. An entry's rows are under `moneyIn` when it brought money into the cash accounts and under `moneyOut` when it took money out, so an account can be in both, and an opposite amount, such as a fee taken from a payout, is negative. An entry that takes back another is on the side of the one it takes back, with a minus. A document in another currency paid through a cash account is under receivables or payables, at what that account received or paid. The move from GST on unpaid invoices and bills to GST that a payment makes is not listed. The total of `moneyIn` is what the cash accounts received and that of `moneyOut` what they paid. Money moved between your own accounts is in neither. For each month `start` plus `opened` plus `between` plus `exchanged` plus money in less money out is `end`. The accounts are read one by one, not at one moment, and `changedWhileReading` is true when the last `end` differs from the ledger's balance of the cash accounts at `to`. Money that is not in the books' currency is not counted, and `unconverted` lists its currencies. `uncoded` is the number of bank lines dated in the period, on the bank accounts in the books' currency, that are not coded: held lines and lines whose coding was taken back count, lines left out do not; their money is in no figure here. Also `unsettled`, `final` and `closedThrough`. Refused as `no_books`, `no_balance_date` (only when no dates are given), `before_opening`, `too_many_months`, `imported_year` when a year taken over from an imported file overlaps the dates, and `too_large` over 250,000 account lines. Counted with the general ledger's file, as sales and spending is. |
| `GET /api/reports/cash-months/export` | Needs `reports.cash_months.export`. The same as CSV: `row` (`at the start`, `opening balances`, `on its way between your accounts` and `moved to or from accounts in other currencies` (each only when not nil), `money in`, `total: money in`, `money out`, `total: money out` or `at the end`), `code`, `name`, `currency`, a column for each month headed `<from> to <to>`, `total` and `note`. Amounts are in whole units with decimals. |
| `GET /api/reports/bank-reconciliation` | `account`: a bank account's id. `date`. `statement`, optional: the balance on the statement, a string of signed minor units of at most 15 digits. Without it the bank feed's balance is used when it is of that day in the books' time zone, else `statement`, `difference` and `unexplained` are null. Each item's `amount` is what it adds to `difference` (statement less books), so an entry with no bank line has its sign turned round; the groups and `unexplained` add up to `difference`. `why` is `uncoded`, `held`, `left_out`, `waiting` (on the way to the ledger), `refused`, `entry_later` (booked after the date), `line_later` (in the books before the bank took it), `no_line` or `differs`. `causes` names what may explain an `unexplained` that is not zero: `no_opening`, `opening`, `missing_lines`, `left_out`. Also answered: `books` (the balance in the books), the `account`, its `currency` and `decimals`, the `opening` entry (counted in `books`, and never listed as a difference), `newestLine` (the date of the newest bank line up to `date`), `unsettled` (the count and postings the ledger has not booked), `closedThrough` and `reconciled`: `null`, or the latest record on or before `date` that was not taken back (`id`, `date`, `statement`, `books`, `by`, `at` and `changed`). `changed` is `null` while nothing moved; otherwise `changed.books` is what the books hold now (`null` when the entries are the same) and `changed.lines` is `true` when the bank lines moved. A group with no item is left out. Refused as `no_books` before set-up, `no_account` for an `account` that is no bank account of these books, and `before_opening` for a `date` before the books start. More than 100,000 bank lines or account lines, or account lines not read from the ledger within 20 seconds, is `too_large`; ask for an earlier date. |
| `GET /api/reports/bank-reconciliation/export` | The same as CSV, sent as the general ledger's file is and counted with it: the two places for preparing files are shared, one for each tenant. |
| `GET`, `POST /api/summary/layout` | How the signed-in person arranged the Summary page of these books. `widgets`, in page order, up to 50, each only `id` (a lower-case letter, then up to 39 of letters, digits and `-`, not repeated), `column` (1 or 2) and `hidden`. POST replaces the whole list and answers it; an id the books do not know is kept. An empty list goes back to the usual page, and GET then answers `widgets` as `null`, as it does before anything was saved. A list of any other shape is 400 `bad_request`. |
| `GET /api/reports/lines` | Nothing: the report lines of the country, `banked`, whether any account is a bank account, and, for each account, its `line`, whether it was `chosen`, `general`, which is `true` only when the line was chosen and is the usual one for the account's type, whether it is `given` by the account being a bank account or having a role, a `suggested` line read from its name, or `null`, and `fromName`, `true` when an added account is on its line only because the name suggested it and nobody has chosen since. |
| `POST /api/reports/lines` | JSON `code` and `line`, both given; `line: null` goes back to the line by default. Answers `changed`, `false` when it was so already, so it can be repeated. Sending the line a `fromName` account is on records it as chosen and answers `true`. |
| `GET .../export` of the reports above | The same, without `page`; answers CSV. Account lines over 250,000 are refused: ask for a shorter period. |
| `GET /api/reports/general-ledger/export?from=…&to=…` | CSV of every line in the range of every account of the chart, by date and entry, with the columns `date`, `code`, `name`, `description`, `contact` (the coding's contact and the parties of documents), `document`, `debit`, `credit`, `currency`, `home amount` (empty for a line in a foreign currency), `entry id`, `note` (the same on every row) and `line note` (the coding's note). It has no opening balances: the trial balance of the day before has those. Over 250,000 lines are refused as `too_large`: ask for a shorter period. This file and the account lines are read in full before the first byte, so a refusal is never a part of a file, and are then written a thousand lines at a time. The server prepares two of these at once, one for each tenant; another is refused as `too_many_requests` with `Retry-After`. A file not fully sent within ten minutes is broken off, and so is one that fails part way: the connection closes before the end, so the client sees a failed download. The accounts are read separately, not at one moment; the note column says so. |
| `GET /api/fx/position` | `date`: what is held and owed in other currencies, [at the rate of that date](bank-accounts-and-coding.md#the-position-at-a-date). What was booked on a later day than `date`, because its own day was locked, is left out. `GET /api/fx/position/export` answers it as CSV. It needs no ledger settings. Refused (400 `refused`, the code in `error.details`) with one `no_rate` for each currency that has no rate on the date or within [the rate age](database-and-settings.md#settings) before it, its `value` the currency, and with `before_opening` for a date before the books start; 409 `conflict` with `no_books` before set-up; `too_large` when a value is too large. |

The [comparison with an old system](parallel-run.md) is also answered here, to
the owner. It needs the ledger settings and stores nothing but the matching.

| Route | Takes and answers |
|---|---|
| `GET /api/reports/compare` | Nothing. Answers `matching`, the one remembered for these books or `null`, `accounts`, each `code` and `name`, to match with, and `gst`, the codes of the accounts held for GST and for GST on unpaid invoices and bills. |
| `POST /api/reports/compare/matching` | JSON: the mapping file of the command. It is checked as the command checks it (`bad_mapping`, `unknown_code`), remembered in place of the one before and answered. It is part of the export and restore of the books. |
| `POST /api/reports/compare` | `date`, and the trial balance as `text/csv`, read with the remembered matching (`no_matching` when there is none; one `no_rate` for each currency held that has no rate for the date, its `value` the currency, and `too_large` when a foreign balance is too large to value). Answers `causes`, each `what`, `found` (`of` and a `link` of `to` and, for one page, `id`; a bank line also has its `account`), `on` (`code`, signed `amount` in minor units, and `earlier`, present and `true` only when all of that amount is income or expense of an earlier financial year, counted on the account for earlier years' profit) and `likely`; then `differences` and `small` (each line's `open` lists the open invoices or bills of exactly what is left, each `of` and `link`), `unmatched`, `pairs`, `waiting`, `monthColumn` (`true` when nearly every income and expense account stays out after the causes with their figure smaller on the same side or zero, so the file may hold one month; causes are answered all the same), `currency` and `decimals`. |
| `POST /api/reports/compare/entries` | `date`, `codes`, the accounts that differ as the comparison names them, separated by commas and URL-encoded (accounts counted together are one code with ` + ` between), and the other system's entries as `text/csv`, up to eight times `ACCOUNTING_WEB_CSV_BYTES`, read with the `entries` columns of the matching: `account`, `amount` or `debit` and `credit`, `date` with its `format`, and if wanted `description`, `reference`, `skip`, `total` and `ignore`. Nothing is stored. Rows of the month of `date` are paired with ledger lines from its first day to 14 days past `date`. Answers `from`, `to`, `currency` and `decimals`; amounts are signed minor units of that currency as strings, a debit positive. A `theirs` item has its `row` in the file (the heading row is 1) and `reference`; an `ours` item has `entryId` and `documents` (`id`, `kind`, `number`). Answers for each of the `codes` its `items` not paired on the same day and amount (`other_day`, `other_account` and `other_amount` have `theirs` and `ours`; `not_here` is a row of the file with no partner in these books and has `theirs` alone; `not_there` is a line of these books with no partner in the file and has `ours` alone) and `explained`, what they add to the difference of ours less theirs, with `daysSummed`, the number of days on which one line and several that add up to it were paired and are not listed, `waiting`, the bookings not in the ledger yet and so not counted, the rows `outside` the month, the `unmatched` accounts of the file and the codes with `foreign` lines, which are not paired. Lines of one document, or rows with one reference, that add up to nothing on an account are not listed. A ledger line dated after `date` can be the partner of a row and is not counted in `explained`. Refuses with `no_matching` or `bad_mapping` (name the columns), `unknown_code` (`codes` or the matching), `too_large` (over 20,000 ledger lines, or rows of the file on the asked accounts: ask fewer `codes`; an upload over the size limit is 413 `too_large` too: send a smaller file) or, with the row and column of the file, `bad_header`, `bad_date`, `bad_amount`, `no_account`, `both_sides`, `long_text`, `field_count`, `total_row`, `total_differs`, `no_rows`, `bad_quotes`, `not_utf8` or `too_many_rows`. It is sent as `text/csv` with `Content-Length`, or is refused as `unsupported_media_type` or `bad_request`. The server takes and pairs two of these at once, one for each tenant; another is refused as `too_many_requests` with `Retry-After` before its file is read. |
| `GET /api/reports/compare/gst-return` | Nothing. Answers `periods`, the GST periods not recorded as filed up to the running one, newest first, each `start`, `end` and `due`. It is empty when there is nothing registered to compare. Needs `tax.returns.read`. |
| `POST /api/reports/compare/gst-return` | JSON: `periodEnd`, the last day of a GST period as `YYYY-MM-DD`, and `boxes`, the text the command takes, such as `5=11500.00,11=575.00,15=1425.00`. Boxes 5, 11 and 15 must be given; 6, 9 and 13 count as zero when left out; the others are compared only when given. Answers `period`, `differences` (`box`, `theirs` and `ours` in minor units, `small` for five cents or less), `items` (ours, only when a box differs by more), `leftOut`, `unclaimed`, `unfiled`, `uncoded`, `waiting`, `currency` and `decimals`. Refused with `bad_boxes`, `period` (no period ends that day), `filed` (the period is already recorded) or `not-registered`. Needs `tax.returns.read`. |

A CSV with nothing to list but something to say has one row with only its `note`.

In JSON, amounts are in minor units; `decimals` beside them says how many places
the currency has, or `null` for one this release does not know. A CSV writes them
with those places, and says `minor units` in the cell when it does not know them.

Postings up to the date that are not booked in the ledger are counted, and the
first 100 listed (the note in a CSV tells the refused from the waiting); in the lines of an account these are all of them, not only that
account's. A refused posting is left out once it has been sent again. A ledger account that is not in the chart is shown, not
dropped. A trial balance with more rows than the ledger answers in one call is
read account by account: it says `oneMoment: false`, leaves out the ledger
accounts that are not in the chart and answers `balanced: null`, as it cannot
tell. A currency other than the home currency is not converted.

Each line of an account carries `description` and `bankLineId`, the text and id
of the bank line it or the entry it reverses was coded from, and `documents`,
what that line paid: id, kind, number and party. They are read from accounting's
own database and are never sent to the ledger. `balanceBefore` and
`balanceAtEnd` are the account's balance before `from` and at the end of `to`,
one per currency, none meaning nothing. They come with the first page only: they
are null on a page asked with `page`, and when the ledger cannot sum the account
within five seconds. `changedWhileReading: true` says something was booked before the range
while they were read: ask again. They are read apart from the lines, so an entry
booked meanwhile with a date in the range can be in one and not the other. The CSV of the lines has a last column
`description`, the bank text and each document paid, and no balances.

The profit and loss is the ledger's balance at the end of the range less the
balance the day before it. Income and expense are both given as positive figures,
and a profit is what is left of income after expense, a loss being negative. With
a comparison, `earlier` is the figure a year earlier and `change` is `amount`
less `earlier`. Each income and expense
account is shown on a report line, taken from its type, role or bank account
until another is chosen;
`GET /api/reports/lines` gives the keys and the type each fits. An account with the
role `tax_pending` is on `tax_unpaid_debit` or `tax_unpaid_credit`, by the side
of its balance, not on the lines of the tax account. `grossProfit` is
the `sales` section less `direct_costs`, `netProfit` is that plus `other_income`
less `expenses`, and `netProfitAfterTax` is that less `income_tax`. A currency
other than the home currency is listed and left out of the totals, with
`yearEarlier: true` where it is of the earlier range.
`oneMoment: false` says the balances were read account by account.

With `byMonth=true`, `months` lists the calendar months of the range as `from`
and `to`, the first and last cut to it, and every figure carries `months`, one
amount for each in the same order, adding up to its `amount`. Without it `months`
is empty and no figure carries any. A range that touches more than twelve calendar
months is refused as `too_many_months`. Where the books are too large for the
ledger to give their trial balance whole, a range of two months or more is refused
as `too_large_for_months`: ask without `byMonth`. The month ends are read one after
another, so an entry booked meanwhile can show in a later month than its date;
`changedWhileReading` does not cover that. The year earlier has no month columns.
The CSV ends in one column per month.

`changedWhileReading: true` says something was booked before the range while it
was read: ask again. `final: true` says the period to the end is locked.
`comparedWith: null` says there is no comparison, because none was asked for or
the books cannot give the earlier range.

The trial balance, account lines, profit and loss, balance sheet, owed and currency
position answers carry `closedThrough`: the day the books are closed through, when
the report's last day is on or before it, else `null`. An owner can reopen closed
books, so this does not make a report `final`. Their CSV files, and the general
ledger's, say the same in the note column.

With both `from` and `to` left out, the profit and loss is of the current
financial year up to today in the books' time zone, and `from` and `to` in the
answer say which dates that was. It starts no earlier than the opening date,
unless the opening balances carry income or expense: then it starts with the
financial year, which takes them in. Without a balance date it is refused as
`no_balance_date`.

Refused by name: `before_opening`, a range that ends before the opening date;
`opening_split`, a range that would split opening balances carrying income or
expense, so start at the start of that financial year or after the opening date;
`no_balance_date`, the same without a balance date to say when the year starts;
`too_many_months`, month columns over more than twelve calendar months;
`too_large_for_months`, month columns of books too large to read whole.
These names are the `code` in the `details` of the error. Choosing a line is
refused as `report_line` when it does not fit the account's type, `no_account`
when no account has the code, and `no_books` before set-up.

The balance sheet is the ledger's balances at the date, in `assets`,
`liabilities` and `equity`, each account on its report line. An overdrawn bank
account, a tax balance or an owners' current account that has turned is shown on
the other side. To equity are added `retained_earnings`, income less expense
before the financial year of the date, and `year_earnings`, that of the year to
the date; without a balance date to say when the year starts, one line `earnings`.
`difference` is assets less liabilities less equity: it is zero unless the books
are wrong or an account of the ledger is not in the chart, and is never made up.
`comparedWith` is the balance date before the year of the date, or `null` without
a comparison, and `earlier` the figures at it; `yearEarlier: true` marks a
converted or unconverted balance of that date.

Balances in other currencies are translated at the rate kept for the date of
their column, or for the days before it that a rate is good for. `converted[]`
lists each with its `code`, `name`, `currency`, `debit` or `credit`, the `value`
in the home currency and the `rate`, `quote` and `rateDate` used. `value` is
unsigned, on the same side as the balance. The exchange clearing account is then
left out, and `unrealised_exchange`, in `equity`, is the
translated balances less what they carry. When a currency has no rate, or an
income or expense account holds another currency, nothing in that column is
translated: the balances are in `unconverted[]` and the clearing account shows
what they carry. The two columns are judged apart, so one may be translated and
the other not. Where either cannot be translated, every `change`
is `null`.
`changedWhileReading`, `final` and `before_opening` are as above, except that a
sheet with a balance in another currency is never `final`: a rate added or
corrected later changes it.

Both reports, and their CSV, also take whole financial years from the
[imported](earlier-years.md#earlier-years) trial balances. The balance sheet does so at the end of
an imported year, the profit and loss for a range that is exactly one, both as
the figures asked for and as the comparison. A year on file comes from the file;
amounts the books also hold for it are never added, and withdrawing the import
shows them. `imported` is present when a file was used: `amount` and `earlier`
say which figures came from one, and `notAdded` that the books also hold amounts
for it. Figures from a file are never `final`: an import can be withdrawn. A
year from a file with nothing before it, on file or in the books, is answered
without a comparison. Nothing yet proves an imported year against the books. An
imported year has no month columns (`no_months_in_imported_year`), and a balance
sheet at one
shows the year's income and expense as `year_earnings`, with whatever the old
system held in retained earnings on its own account.

What is owed lists under `receivable` and `payable`, by contact, each invoice and
bill dated up to `date` with something still owing then, or with a payment that is
not in the books (below): its `total`, `paid` and `owing`. One whose own entry
the books did not take (`unheld`) is given in the side's `notInBooks` (`id`,
`number`, `party`, `total`, `decimals`), absent when there is none, and its
`total` is in no sum. With nothing paid or credited it is not in `contacts`,
`totals` or `control`. Money paid or credited against it still counts while it
is less than the document's total: it is then also listed in `contacts`, with a
`total` of 0, `unheld: true` and an `owing` below zero, which `totals` and
`control` include. One paid in full is not listed, and `difference` shows it.
A bill or typed invoice whose void
the books refused is counted, with `voidRefused: true`. A payment marked as dealt
with is in no sum. A payment counts from the date it was paid, not the day it was typed,
and no longer from the date of its reversal. A payment still waiting for the
ledger counts. One whose posting the ledger refused or found in conflict is not
in the books and does not count: `notBooked`, on the document and in `totals`,
says how much that is. A refused coding of a bank line releases the line, so it is
not counted at all. `age` counts from the due date, else
the document date: `notDue`, `to30`, `to60`, `to90` or `over90` days past it.
A due date is the one that came with the last delivery of the invoice that was
accepted or unchanged, a held one only once it is released, else the one the
open-items file gave. It is taken as it stands now, also for an earlier `date`. A
document with neither ages from its own date, and on credit terms shows as days
past before it is due.
`totals` sums them per currency; no home currency total is converted.
`control` sets the balance of the control account at the date, `ledger`, against
the sum of the documents, `documents`; `difference` is the first less the second
and is never hidden. It can be a journal to the control account, a payment made
before its invoice, an opening balance with no items typed for it, or a posting
that is not booked in the ledger. Dates before the opening date are refused as
`before_opening`, and more than 10,000 open documents as `too_large`. The CSV
has a row per document with its amount under its age and, in `paid not booked`,
what `notBooked` gives, then the totals, control balance and difference of each
side, and a row for each of `notInBooks`.

The balance sheet, what is owed and the GST account check also say what was
booked later: entries dated on or before `date` and booked after it, because the
period they are dated in was locked. `bookedLater` has `entries`, each with its
`date`, the day it was `bookedOn`, the `kind` of posting and its `amount`, and
`totals` per currency. The balance sheet gives a list of these, one for each bank
account with its `code` and `name`; what is owed gives one for each side, and the
check one for the tax account. An amount is positive when it adds to the figure
it sits beside: money into a bank account, more owed to or by the business, more
tax to pay. Bookings still waiting for the ledger are listed, refused and
conflicted ones are not, nor is a bill since voided. `bookedLater` is left out when there is nothing to list.
The CSV of the balance sheet and of what is owed has a row for each entry.

## Credit notes, refunds and set-offs from a program

What each one does is in the [guide](../guide/credit-notes.md).

### A credit note on a sales invoice

Send it to
`POST /api/sales/invoices/{id}/credits`:

```json
{
  "id": "6f1c0f2e-9d5e-4f0f-8a57-1f2f0b7a1c11",
  "number": "CN-1",
  "date": "2026-07-10",
  "reason": "Two chairs returned",
  "lines": [{ "line": 1, "gross": "23000" }]
}
```

- To see what it would book first, send `date` and `lines` alone to
  `POST /api/sales/invoices/{id}/credits/plan`, which writes nothing.
- Send it as `application/json`.
- `id` is a UUID you choose, in lower case. If you get no answer, send the same credit note
  again with the same `id`, which changes nothing. A new `id` is a new credit
  note. If one is shown as not booked, send it again with a new `id` and the
  same `number`. If that is refused as `credit_number` or `credit_amount`, the ledger may hold an entry for
  the first one, which still counts: ask the person who runs the server to compare
  the books.
- `line` is the line of the invoice, counted from 1 in the order
  `GET /api/sales/invoices/{id}` lists its lines, and `gross` the amount
  taken off it with GST, in cents.
- `gross` is written as text, digits only, such as `"23000"`, with at most
  15 digits and no leading zero. There are at most 1000 lines, and the whole
  request is at most 16 KiB unless your server allows more.
- `number` is 1 to 50 characters and `reason` 1 to 500.
- `date` is not before the invoice, is after your opening date and is not after
  today in the time zone of your books.

A `date` in a closed period is booked on the first open day, the day after the
close, and only when you name that day: the plan answers it in `moved.bookedOn`,
and booking sends it as `?bookOn=`. The credit note keeps its own date, and what
is owed changes from the day it is booked, so reports of the closed period stay
as they are. A plan whose `warnings` hold `likely_credit` found a credit note of
this invoice with the same lines and amounts: check that you are not entering it
twice.

The answer is the invoice with its credit notes in `credits`: `id`, `number`,
`date`, `reason`, `amount` with GST, its `tax`, and `booked`, which is `pending`
until the ledger has taken it, then `booked`, or `not_booked` when the ledger
did not take it as sent. Either the ledger refused it, which frees its number and
its amount, or it already holds another entry for it. In the second case the
credit note is not taken off what the invoice owes, but keeps its number and
still counts against what can be credited, so a refusal can give less than is
shown as owing. A pending credit note already counts against what is owed.

A refusal says why in `details`. `credit_amount` gives in `value` the most that
can be credited now, in cents, with `row` the line when one line's amount was
refused. `credit_discount` is the same where a [discount
line](../guide/credit-notes.md) lowers what a line can take, with a second
detail `discount` giving in `value` the discount in cents. The other codes are
`credit_lines`, a line that is missing, repeated or not on the invoice;
`not-built`, a credit that is [not built
yet](../guide/credit-notes.md#when-the-credit-leaves-nothing-owed);
`gst_differs`, the same section's refusal of more than rounding, which sending
again does not change; `credit_date`, a
date that does not fit; `credit_number`, a number another credit note already
has, for this invoice or any other; `credit_exists`, an `id` used for another
credit note; and `no_role`, a chart where the person who runs the server has
not yet set the receivable or tax pending account.

An open item with a credit note cannot be removed, which is refused as
`item_credited`.

### A refund through a gateway

A program sends `POST /api/sales/invoices/{id}/refunds`:

```json
{ "id": "9b2f6c1e-3a57-4c8e-9d61-0f5a2f7b8c22", "date": "2026-07-15", "account": "620", "amount": "23000" }
```

`account` is the code of the gateway clearing account the money came out of, and
`amount` is in cents of the invoice's currency, at most what the invoice owes back. `id` and `date` work as
for a credit note, and `date` is the day the money went back. A sent invoice
refunded by bank transfer is recorded the same way: record the refund here with
a gateway clearing account, then code the money out on the bank line to that
same account, not to the invoice. That works for money in the books' currency
only.

On an invoice in EUR or USD the receivable account gives the money up at the
value it is booked at, the invoice's rate, and the tax is taken back at that
rate. The gateway account gives it up at the value it carries it at, and the
difference is an exchange gain or loss; the books need the `fx_clearing` and
`fx_result` accounts. Each line of the entry names its own currency. When the
gateway account holds less than the amount, the missing part is valued at the
[rate](bank-accounts-and-coding.md#exchange-rates) of `date`, refused with
`no_rate` when there is none that recent, and the preview warns that the account
goes below zero. A warning does not stop the refund from being recorded, and in
the preview the tax rows of a refund are below zero: tax taken back. A refusal
saves nothing, so send the same `id` again once its cause is fixed.

A program undoes one with
`POST /api/sales/invoices/{id}/refunds/{id of the refund}/undo`.

### A supplier's credit note

The page books one on a bill in any currency. From your own programs, send
`POST /api/purchases/bills/{id}/credits`, or
`POST /api/purchases/bills/{id}/credits/plan` to see what it would book. Both take
what the calls for a sales invoice take, above. `number` is the supplier's, which
no other credit note on a bill of that contact may have, whatever the capitals or
spaces. `date` is not before the bill. If the credit note reached you later than
its date, send that day as `received`, from `date` to today: the books take the
credit on that day, and GST that moves or is given back counts for it. Without
`received` it is the same day as `date`. The page does not ask for it yet.

A line of the bill is counted from 1 in the order
`GET /api/purchases/bills/{id}` lists its lines.

### A set-off

A program sends `POST /api/purchases/bills/{id}/set-offs`, where `{id}` is the
bill to pay:

```json
{ "id": "3f7a2b90-6d1e-4a55-b3c8-1d9e4f6a7b33", "date": "2026-07-15", "from": "c4d8e1f2-0a6b-4c9d-8e7f-5a4b3c2d1e0f", "amount": "23000" }
```

`id` is a new UUID you choose for each set-off: after a lost answer, send the
same request again and nothing is booked twice. The same `id` with other
content, or after its set-off was taken back or refused by the books, is
`payment_exists`: choose a new one. `date` is after the books' opening date, not
before the day you received the latest credit note of the credited bill and not
after today, and in a closed period you add `?bookOn=` with the first open day.
`from` is the `id` of the credited bill, and `amount` is text, a whole number of
cents (the smallest unit of the bills' currency) above zero, such as `"23000"`,
at most what the supplier owes on it and what you owe on the other. Both bills
are in the same currency, and `amount` is in its cents. The two are of the same supplier when they have the
same contact, or, where one has none, the same name, whatever the capitals or
spaces. `?dryRun=true` shows the booking before the first send. A dry run of an
`id` already sent answers `payment_exists` even when the set-off stands: after a
lost answer, send the same request without `dryRun`, and only if that answers
`payment_exists` choose a new `id`. The answer for the bill to pay lists the
credited bills it can take, as `setOffs`, each with what the supplier owes. Each
bill lists the set-off under **Payments**, below zero on the credited one, and
**Take back** there undoes it on both.

Between two bills in another currency than your books', each bill gives up the
value it was booked at, in proportion, and the difference between the two is an
exchange gain or loss. GST on the bill paid is claimed at that bill's rate. The
books need the accounts for money in another currency (the roles `fx_clearing`
and `fx_result`). Bills in two different currencies cannot be set off.

While the books have not yet booked a payment of the bill, a credit that would
adjust or move money already claimed may be refused as `not_booked`: try again
shortly.

An open item from your old system is credited like an approved bill, up to what
was unpaid at the opening day; more is refused as `credit_opening`. The other
refusals are those of a sales credit note, and `entry_refused` for a bill the books do not
hold, because the ledger refused it or holds something else for it: the bill shows
which. Sending it again changes nothing until that booking is put right. A bill
still waiting to be booked takes a credit note, as it takes a
payment. A chart without a payable or tax pending account, or
without a tax account where the credit adjusts GST, is `no_role`.
