# Credit notes

A credit note takes back part or all of a sales invoice: goods returned, a price
reduced, a charge made by mistake. The invoice stays as it was, and the credit
note is booked beside it. A supplier's credit note on one of your bills is
entered [the same way](#a-suppliers-credit-note).

An invoice that is wrong: enter a credit note, or correct it where it was made.

An owner of the books (permission `sales.credits.write`) enters one on the
invoice:

1. Open the invoice in **Invoices** and choose **Enter a credit note**.
2. Give the number, the date and the reason, and write the amount taken off each
   line, with GST. Leave a line empty to leave it as it is.
3. **What will be booked** shows the accounts before anything is written.
4. Choose **Book the credit note**, then **Book it**. A credit note cannot be
   voided.

The invoice then lists it under **Credit notes**. The link is not offered when
nothing is left to credit.

A credit note on an invoice in another currency is written in that currency and
can take back money already paid, like any other. It is booked at the exchange
rate of the invoice, not of its own date, so it makes no gain or loss. A later
payment does, on what is left, and so does a refund of money already paid. [How it is valued](../adr/0015-carrying-foreign-money.md#a-credit-note-on-a-document-in-another-currency)
has an example. That GST is taken back at the invoice's rate is still to be
confirmed with Inland Revenue.

When the books are closed for the date you give, the page says that it is booked
on the first day that is open, and the button reads **Book it on** with that day.

When a credit note of this invoice already has the same lines and amounts, the
page says so and gives its number: check that you are not entering it twice. You
can still book it.

The same can be done through the API, with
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

The GST of a credit note is its line's share. The amount the invoice still owes
drops by the credit, in **Invoices**, in Lines to code and in the report of what
is owed from the date of the credit note, or from the day it is booked when
that is later.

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

A refusal says why in `details`. `credit_amount` gives in `value` the most
that can be credited now, in cents, with `row` the line when one line's amount
was refused. The other codes are `credit_lines`, a line
that is missing, repeated or not on the invoice; `not-built`, a credit that is
[not built yet](#refunding-money-already-paid); `credit_date`, a date that does not fit; `credit_number`, a number
another credit note already has, for this invoice or any other; `credit_exists`, an `id` used for another credit note; and
`no_role`, a chart where the person who runs the server has not yet set the
receivable or tax pending account.

The invoice list keeps the full total of a credited invoice. In the report of
what is owed, its total is less the credit notes dated up to that day. An open
item with a credit note cannot be removed (`item_credited`). A payment from the
system that sends your invoices that is more than what is left after the credit
is held for you to look at.

## Refunding money already paid

A credit note can be for more than is still owed. The invoice then shows a
negative amount owing: money to give back. When the money leaves your bank, open
the line in Lines to code and choose the invoice. Money owed in another currency
is refunded from a bank line of that currency. It is listed with the amount to
refund, and you can refund part of it. The refund shows on the invoice as a
payment below zero. An invoice your invoicing system sent is not listed there:
see the next section.

To undo the coding of the original payment after a refund, undo the refund first.

One credit is not built yet: one that leaves nothing owed on the invoice while
the sales and GST already counted for your return do not match, to the cent,
what the invoice keeps under each tax code. It can happen when one line is
credited past what is unpaid on it and another is not, or on an invoice with a
discount line. It is refused as `not-built`.

There is no invoice here for a sale from before your opening date. Code its
refund to an income account other than the sales account, which moves only with
documents, and choose Sale with GST, or the code the sale had.

## Money paid back through a payment gateway

When the money goes back by card, or on an invoice your invoicing system sent,
record the refund on the invoice, after its credit note. While the invoice owes
money back, its page has **Record a refund**: pick the gateway clearing account
the money came out of, the day and the amount. An owner of the books can do
this. A refund recorded this way is under Payments, and **Take back** there
undoes it. It is not offered for money owed in another currency. A program sends `POST /api/sales/invoices/{id}/refunds`:

```json
{ "id": "9b2f6c1e-3a57-4c8e-9d61-0f5a2f7b8c22", "date": "2026-07-15", "account": "620", "amount": "23000" }
```

`account` is the code of the gateway clearing account the money came out of, and
`amount` is in cents, at most what the invoice owes back. `id` and `date` work as
for a credit note, and `date` is the day the money went back. A sent invoice
refunded by bank transfer is recorded the same way: record the refund here with
a gateway clearing account, then code the money out on the bank line to that
same account, not to the invoice.

A program undoes one with
`POST /api/sales/invoices/{id}/refunds/{id of the refund}/undo`.

If your invoicing system later sends the same refund, that delivery is held and
nothing is booked twice.

## A supplier's credit note

A supplier's credit note is entered against the one bill it takes back, which has
to be a bill approved here. It needs the permission
`purchases.credits.write`, which an owner has. Open the bill and choose **Enter a
credit note**. Give the supplier's number, its date, why it was given, and the
amount with GST for each line it credits. The page shows what will be booked, and
says how much the supplier will owe you when the credit takes back money you have
paid. **Book it** asks once more, because a credit note cannot be voided.

The page is offered for bills in your books' currency. For a bill in another
currency, or from your own programs, send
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

A credit takes what you have not paid first. What you owe drops by it, later
payments claim only the GST that is left, and nothing already claimed changes.
A bill in another currency is credited at the bill's exchange rate.
The books debit the account payable and credit the line's account and the GST
not yet paid.

A credit can also take back money you have already paid. The bill then shows a
negative amount owing: money the supplier owes you. On the payments basis you
may by then have claimed more GST than the credit leaves on a line. You give the
difference back in box 9 of the return for the day you received the credit
note, and the books move it from the GST not yet paid to your GST account. A
bill of $1,150.00 with $150.00 GST, credited by $230.00:

| Paid before the credit | Box 9 | Supplier owes you |
| --- | --- | --- |
| $400.00 | nothing | nothing: you still owe $520.00 |
| $1,000.00 | $10.43 | $80.00 |
| $1,150.00 | $30.00 | $230.00 |

A credit for more than is unpaid on its own line, on a bill where other lines
still wait for money, moves the money over: it now pays those lines, and their
GST is claimed for the day you received the credit note. Take a bill of two lines of
$1,150.00, $460.00 of it paid ($230.00 counted on each line), and a credit of
$1,035.00 on the first line:

- $115.00 is left of line 1, with $15.00 GST. You had claimed $30.00 on it, so
  you give back $15.00 in box 9.
- The other $115.00 you paid on line 1 now pays part of line 2, and you claim its
  $15.00.
- You still owe $805.00, and paying it claims the $105.00 left.

The $115.00 that moved is in your return's purchases twice: once as paid on line
1 and once as paid on line 2. The box 9 amount corrects the GST, not the total,
and where line 1 carries no GST nothing corrects either. This is our reading of
the payments basis, still to be confirmed with Inland Revenue.

When the supplier's money reaches your bank, open the line in Lines to code and
choose the bill. The refund changes no GST.

Instead of a refund you can set the money off against another bill of the same
supplier. That pays the other bill: you owe that much less on it, and you claim
its GST for the day of the set-off. No money account is touched. Credit
$230.00 on a paid bill and set it off against a bill of $575.00: you claim
$30.00 for that day, $345.00 is left to pay, and paying it claims $45.00. This is
our reading of the payments basis, still to be confirmed with Inland Revenue.

An owner of the books does it from the bill that was credited:

1. Press **Use it on another bill**, under its payments.
2. Pick the bill. The list has the bills still to pay under this supplier's
   name, whatever the capitals or spaces. A bill that shares the contact under
   another name is not in it.
3. Give the day of the set-off, not before the day you received the credit
   note and not after today, and the amount. It starts at the most that can be
   used.
4. Read which credit pays which bill, check **What will be booked**, then press
   **Record the set-off**.

The same can be started from the bill to be paid. When the supplier owes you
money on another bill, it says so under its payments: press **Use it on this
bill**, pick the credit under **Which credit?** (the only one is picked for
you), and go on as above.

Both bills are in your books' currency. Each lists the set-off under
**Payments**, with a link to the other, and below zero on the credited one.
**Take back** there undoes it on both.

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
cents (the smallest unit of your books' currency) above zero, such as `"23000"`,
at most what the supplier owes on it and what you owe on the other. Both bills
are in your books' currency. The two are of the same supplier when they have the
same contact, or, where one has none, the same name, whatever the capitals or
spaces. `?dryRun=true` shows the booking before the first send. A dry run of an
`id` already sent answers `payment_exists` even when the set-off stands: after a
lost answer, send the same request without `dryRun`, and only if that answers
`payment_exists` choose a new `id`. The answer for the bill to pay lists the
credited bills it can take, as `setOffs`, each with what the supplier owes. Each
bill lists the set-off under **Payments**, below zero on the credited one, and
**Take back** there undoes it on both.

While the books have not yet booked a payment of the bill, a credit that would
adjust or move money already claimed may be refused as `not_booked`: try again
shortly.

The refusals are those of a sales credit note, and two more: `open_item` for an
open item from your old system, and `not_booked` for a bill the books do not
hold, because the ledger refused it or holds something else for it: the bill shows
which. A bill still waiting to be booked takes a credit note, as it takes a
payment. A chart without a payable or tax pending account, or
without a tax account where the credit adjusts GST, is `no_role`.

Not built yet, and refused as `not-built`:

- A credit that takes money you have paid on a line whose GST cannot be claimed
  yet, for want of a tax invoice, or has been written off.
- The case under [Refunding money already paid](#refunding-money-already-paid)
  where the GST counted and what the bill keeps under a tax code differ by a
  cent.

## What a sales credit note does to the GST return

On the payments basis, a credit note on money not yet received takes nothing
back: GST is owed on money received. GST you owed on money received is taken back
when you refund it, in the period of the refund, in the same boxes as the sale.
That treatment is still to be confirmed with Inland Revenue.

## Undoing a credit note

A credit note entered by mistake can be undone, yours or a supplier's; the button
for it comes to the page next. Undo is for a credit note nobody else has. The
books cannot tell whether you have sent one, so leave a credit note your customer
already has, and send an invoice for the amount instead.

Undo is refused while a later credit note stands on the same invoice or bill,
after a refund or a set-off, while the GST is written off, and, where the credit
note moved GST, after a later payment. A payment whose GST a credit note adjusted
or moved cannot be undone. A bill with a credit note cannot be voided until the
credit note is undone.

If the GST return that held the credit note is already recorded as filed, that
return stays as it was, and the undo is shown as
[an entry from a period already filed](gst-return.md#entries-from-a-period-already-filed)
is.

## Not built yet

- Setting a credit off against another invoice.
- Setting off, or a refund through a payment gateway, in another currency than
  your books.
- A credit note from the system that sends your invoices. An invoice that
  arrives with one, or with a refund, is still held.
