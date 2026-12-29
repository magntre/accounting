# A bank feed and a billing system

The commands use `books` and `$MAGNTRE_HOME` as set up under
[Books](../../deploy/README.md#books) for the installation bundle. `<tenant>` is
the id in `$MAGNTRE_HOME/tenant`.

## A bank feed

**The bank feed program cannot reach accounting yet.** It waits for a Go release
with a fix in its TLS library, and until then
[statement files](../guide/bank-files.md) are the way in. If you try it, the
feed's run says `accounting answered Unavailable`, and `accounting-feed` logs
`connection refused` with `ERR_SSL_NO_SUITABLE_SIGNATURE_ALGORITHM`.

A bank feed is a separate program that sends a bank account's lines
([contract](../../proto/magntre/bank/v1/bank.proto),
[why](../adr/0006-bank-feed-lines.md)). Bind it before its first call:
`bank feed --account 100 --sub <its caller name at the core>` prints the bank
account id that the feed is configured with. One account takes one feed: to change
it, unbind first.
`--unbind` stops it and forgets the time of its last pull, its balance and its
pending lines.

`listen` serves the feeds. An answer counts the lines sent: `added`, `known`,
`changed`, `before_start` and `held`, a line kept aside because a file, an earlier
feed or a coded line now gone may be it. A `changed` line keeps the new amount,
date or description beside the old ones. `gone` counts the lines this call marked
gone: sent by this feed before, dated inside the request's range, and not in it.
They are not removed, and the mark is cleared when the bank sends them again, which
counts them as `known` or `changed`. It registers the target `accounting` at the core, with
the scopes `accounting.bank_lines`, `accounting.invoices` and `accounting.payroll`, so the core's configuration names that target
and lets this plugin register it, and grants each feed the scope for its tenant.
Whoever can reach the port can use up its 16 connections and make the listener
hold up to 256 MiB, before any token is checked, so it must not be reachable from
untrusted hosts.

A refused request says why in the `magntre-refusal` trailer:

| Status | Reason |
|---|---|
| `INVALID_ARGUMENT` | `BAD_REQUEST`, `TOO_MANY_LINES`, `BAD_LINE`, `SAME_ID_TWICE`, `TOO_MANY_PENDING`, `BAD_PENDING_LINE`, `BAD_BALANCE` |
| `NOT_FOUND` | `UNKNOWN_ACCOUNT` |
| `FAILED_PRECONDITION` | `NOT_BOUND`, `CURRENCY_MISMATCH`, `STALE_PULL`, `CLOCK_AHEAD` |

A refusal of one line also has `magntre-line`, counted from 0, and
`magntre-field`. A feed with more than 1,000 lines sends them as shorter ranges
of dates. A day of more than 1,000 lines cannot be sent: each part of it would
mark the others gone. The same request is refused again until the feed or the books
change: a `STALE_PULL` needs a newer pull, and a `CLOCK_AHEAD` a corrected
clock. `BAD_PENDING_LINE` counts `magntre-line` in `pending.lines`, and
`CURRENCY_MISMATCH` in `lines` or `pending.lines`; a refused balance has `magntre-field` and no `magntre-line`. A
request holds at most 500 pending lines, whose amounts may be zero. One without `pending` leaves the last
set, and an empty one clears it. A balance older than the one kept is ignored,
and the call still succeeds. Each call is logged with the tenant, the feed's name
and the counts or the reason.

Any call to this listener that waited too long for a lock in the database is
answered `UNAVAILABLE`: nothing of it was kept, so send it again in a moment.
The log line of it says `call failed` with the reason `lock`.

| Variable for `listen` | Meaning |
|---|---|
| `ACCOUNTING_LISTEN` | Address and port, such as `0.0.0.0:8443`. |
| `ACCOUNTING_LISTEN_CERT`, `ACCOUNTING_LISTEN_KEY` | The listener's certificate and key. |
| `ACCOUNTING_LISTEN_CALLER_CA` | The authority of a caller's certificate, where one is presented. |
| `ACCOUNTING_CORE_ADDRESS`, `ACCOUNTING_CORE_CA`, `ACCOUNTING_CORE_SECRET_FILE` | The core, as for the commands that call the ledger. |
| `ACCOUNTING_CORE_ISSUER` | The `issuer` of the core's configuration. |

In `bank lines`, a line marked `[gone at the bank]` is no longer sent by the
feed. It is not coded, and if it was coded before, it stays so until `bank undo`.
A coded line marked `[changed at the bank]` has another amount or date than the
one that was coded: undo it and code it again.

A line marked `[held]` may be one already stored. Say which it is:

- `bank same --line <held> --as <stored>`: the stored line has the same
  amount and is a file's line or a coded line marked gone, dated at most 3 days
  apart, or an earlier feed's line of the same date. The stored line stays, with
  its coding, takes the feed's ids, date and description, and the held line is
  removed. This is not undone.
- `bank different --line <held>`: the line counts and can be coded.

After the lines, `bank lines` shows the pending lines the feed last sent, the sum
of the held ones, the balance at the bank and when the feed last pulled, marked
when that is over two days ago. Pending lines and the balance count in nothing.

An upload with a line that a feed sends too is not removed: exclude its lines
instead. Lines a feed sent cannot be removed as an upload, only excluded one by
one.

## A billing system

`listen` also serves the [invoice contract](../../proto/magntre/invoices/v1/invoices.proto)
under the scope `accounting.invoices`
([why](../adr/0009-invoices-from-a-billing-system.md)). `UpsertContact` stores one
contact per tenant and source id. A refused contact names the field in
`magntre-field`, and no contact is logged.

`ReceiveInvoice` books an invoice and its payments, or holds the delivery and says
why. Before the billing system is pointed here, set up the books and the tax
settings, give accounts the roles `receivable`, `sales` (an income account),
`tax` and `tax_pending`, and map each gateway. A missing role
fails the call, and the sender tries again. The postings wait for `outbox run`
or `outbox deliver`; one that the ledger refuses cannot yet be sent again.

An invoice may be in EUR or USD. Give the roles `fx_clearing` and `fx_result`
accounts too (`fx_clearing` takes only an account without postings), and add the
[rates](bank-accounts-and-coding.md#exchange-rates) for the days it is billed and paid on. One held
with `NO_RATE` stays held until you release it: do so once its rates are there.
It need not be sent again. A payment in another currency than its invoice stays
held. Money a gateway holds in EUR or USD leaves its account on the
[bank line it arrives on](bank-accounts-and-coding.md#lines-in-a-foreign-currency).

With opening balances booked, an invoice billed on or before the opening date is
not booked again. One paid in full by that date is only kept. One open then must be
among the [open items](open-items.md#open-invoices-and-bills) under the same number and currency,
with an open amount that
is its total less what was paid by that date, and with no bank line paying it: its
later payments are booked against that entry. Otherwise it is held.

The lines recorded for a booked invoice keep their descriptions, and the export
of everything carries them. A line of no amount is not recorded. An invoice
matched to an open item has that item's lines, which have no description.

A held delivery posts nothing, and sending it again unchanged leaves it held:

```sh
books held list --tenant <tenant>
books held release --tenant <tenant> --invoice <id> --content <content> --note "gateway mapped" [--book-on <day>] [--by <name>]
books held dismiss --tenant <tenant> --invoice <id> --content <content> --note "a test invoice" [--by <name>]
```

`content`, as listed, names the delivery you looked at. When a different one is held
by then, nothing is done: list again.

Release it once the cause is fixed, for example a gateway that was not mapped: the
kept delivery is taken in again, and stays held if the cause remains. Dismiss one
whose content must never be booked: the sender is still answered that it is held, also
when it sends the same content again, unless the invoice is booked and only
payments now left out set it apart, as below. A different delivery of an invoice that was
never booked is held as `DISMISSED_BEFORE` until it is released, which takes it
through the usual checks. Dismissing on an invoice that is booked also leaves out
the payments in that delivery that are not booked: later copies are taken without
them, and for one sent again with another amount or date the sender is answered
that it is held, with `DISMISSED_BEFORE`. `total` is an amount in the invoice's currency, and empty when
it cannot be read. A release is not taken when a newer delivery of the invoice has
arrived: dismiss the held one. The reason codes are those of the
[invoice contract](../adr/0009-invoices-from-a-billing-system.md). The list shows
`PAYMENT_LEFT_OUT_BEFORE` instead when a payment left out before has come again
with other values.

`PERIOD_CLOSED` is also given: the invoice or a new payment on it is dated in closed
books, and nothing of the delivery is booked. Release it with `--book-on` set to
the first open day, or reopen the books first. The entries are booked on that day
and keep their own day, and so does the GST. A release reads the ledger's lock, so
`held release` needs the ledger settings. A lock set only in the ledger is not seen
when a delivery arrives.

An invoice whose own entry the ledger refused is held too, though its delivery was
answered as accepted: as `PERIOD_CLOSED` for a lock and `LEDGER_REFUSED` for any
other refusal. The sender's answers do not change. Nothing is booked against the
invoice in the ledger until it is released: a payment of it waits, unsent. Releasing it books the
entry again, on the first open day where its day is closed, and the waiting
payments with it. It cannot be dismissed, only released. A payment refused before invoices were held this way shows in
`books outbox list` with a key starting `acc:pay/`. Once its invoice is in the books,
its line under **Refused bookings** has **Try to book it**.

An invoice billed on or before the opening day and paid after it, which matches no
open item, is `BEFORE_OPENING_UNMATCHED`. Released with `--book-on` set to the day
after the opening day, or the first open day if later, it is booked as a sale of
these books with the payments dated after the opening day. Release it like that only
for a sale the old system never had. One it counted is in the opening balances
already: import it as an open item with the same number and the amount still owing,
then release it. The payment is taken against that item, also one through a payment
service, and no sale is booked. The item must have that number exactly, the sale's
currency and open amount and nothing paid or credited against it; it may spell the
customer differently. A release while items have that number and not exactly one
of them fits is refused as `open_item_differs`, saying how;
to change an item already imported,
[remove it](open-items.md#remove-one) and import it again (one a bank line pays
is removed only after `bank undo`). Dismiss only a sale whose
payment is in the books some other way. A release with that day
is refused as `paid_before_opening` when part was paid earlier, and as
`gst_before_books` when it has GST and the basis for its date is neither the
payments nor the invoice basis. For the first, which the list gives as `PAID_BEFORE_OPENING`, import what is
still owing as an open item, with the same number and that amount, and release it
without a day. For the second, dismiss it and ask Inland Revenue, or your
accountant if you have one, how to book the money. The billing system
is told `BEFORE_OPENING_UNMATCHED` in every one of these cases. `held list` gives
`alike`: the numbers of open invoices that may be the same sale.

The browser API offers the same three:

- `GET /api/invoices/held` gives 100 invoices and `next`, which is passed as `after`
  for the following ones. `openDay` is the first open day when one of them is held
  as `PERIOD_CLOSED`, and `null` otherwise. `startDay` is the day a
  `BEFORE_OPENING_UNMATCHED` one is booked on. Both speak for that page of 100 only.
  A `BEFORE_OPENING_UNMATCHED` invoice has in `alike` up to three numbers of open
  invoices that may be the same sale; for the others it is empty.
  `leftOut`, on the first page only, has the count of the invoices billed and paid
  up to the opening day, which are not booked, and lists up to 100 of them.
- `POST /api/invoices/held/release` with
  `{ "invoice": <id>, "content": <content>, "note": <text> }`, and `"bookOn": <day>`
  for closed books or a `BEFORE_OPENING_UNMATCHED` invoice (the day is `openDay` or
  `startDay`), answers `released`, `matched` when the payments were taken against an open
  item and no sale was booked (`customer` is the name on that item), `held` with the reason that remains, or `stale`
  for that newer delivery. A day that is no longer the right one leaves it held: read
  the list again for the day. It answers 400 `refused` with the detail
  `paid_before_opening`, `gst_before_books` or `open_item_differs` in the cases
  above. The `value` of `open_item_differs` says in words what differs.
- `POST /api/invoices/held/dismiss` with the same body answers `dismissed`.
- `POST /api/invoices/held/leave-out` with the same body answers `leftOut`. It
  takes only an invoice the ledger refused, with no payment, credit note or
  refund of it recorded: it answers 400 `refused` with the detail
  `not_leavable` for any other invoice and `recorded` when one of those is. The
  same content sent again then answers `UNCHANGED` and another copy `HELD` as
  `DISMISSED_BEFORE`, also one that only cancels the unpaid sale, though nothing
  then waits for a person. Its number is free for another invoice.
- `POST /api/sales/invoices/<id>/left-out/book` with `{ "payment": <payment> }`,
  and `?bookOn=<day>` for closed books, books a payment dismissed before and
  answers `booked`. `<id>` is the invoice's id in this interface, not the billing
  system's, and `payment` comes from `paymentsLeftOut` of that invoice. It needs
  the permission of a release. It answers 400 `refused` with what stops the
  payment, such as `unknown_gateway`, or `overpaid` when the invoice owes less than
  it; `book_on` has the first open day. A payment not left out answers 409
  `conflict` with the detail `not_left_out`, also when the request is sent a second
  time, so after a lost answer read the invoice: the payment is under `payments` if
  it was booked. An unknown invoice answers 404 `not_found`, as does one left out
  of the books, though its `paymentsLeftOut` still lists the payment. A later copy of the invoice that carries the payment unchanged does not
  book it again. One that no longer carries it is `HELD` as `PAYMENT_REMOVED`, as
  for any booked payment.

A release or dismiss of an invoice with nothing held, also one sent a second time,
answers 409 `conflict` with the detail `not_held`, and with `held_changed` when a
different delivery is held than the one named. A note is 1 to 500 characters on one
line.

A payment a billing system reports will go to a clearing account, never
straight to a bank account: the bank line that pays it out is coded to the same
account. The owner chooses it for each gateway code and currency in **Settings**,
**Payment gateways**, which also gives the account the role. The same is done with
commands:

```sh
books accounts role --tenant <tenant> --code 610 --role gateway_clearing
books gateways set --tenant <tenant> --gateway <code> --currency NZD --code 610
books gateways list --tenant <tenant> [--history]
```

The gateway code is the one the billing system sends. Setting it again moves
later payments to the other account. No setting is changed or removed:
`--history` lists each with its time and who set it, the latest first.
