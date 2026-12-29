# Credit notes

A credit note takes back part or all of a sales invoice: goods returned, a price
reduced, a charge made by mistake. The invoice stays as it was, and the credit
note is booked beside it. A supplier's credit note on one of your bills is
entered [the same way](#a-suppliers-credit-note).

An invoice that is wrong: enter a credit note, or correct it where it was made.
One that was right but will not be paid is a [bad debt](bad-debts.md).

An owner of the books enters one on the invoice:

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

The date is not before the invoice, is after your opening date and is not after
today in the time zone of your books. A program can do the same: see
[credit notes from a program](../operator/routes-sales-purchases-and-reports.md#credit-notes-refunds-and-set-offs-from-a-program).

The GST of a credit note is its line's share. The amount the invoice still owes
drops by the credit, in **Invoices**, in Lines to code and in the report of what
is owed from the date of the credit note, or from the day it is booked when
that is later.

The invoice shows whether each credit note is booked. One on its way to the
books already counts against what is owed. If one is shown as not booked, ask
the person who runs the server before you enter it again: it may still count
against what can be credited.

The invoice list keeps the full total of a credited invoice. In the report of
what is owed, its total is less the credit notes dated up to that day. An open
item with a credit note cannot be removed. A payment from the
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

### When the credit leaves nothing owed

GST is worked out payment by payment, so what your returns have counted can be a
cent away from what the invoice keeps. One line credited past what is unpaid on
it, or a discount line, can also leave a difference under a GST code. The credit
note that leaves nothing owed books the difference, so that both agree. It goes
in the period of the credit note's date, or for a supplier's credit note the day
you received it. If that return is already recorded as filed, the difference
goes in a later one. A recorded return is never changed.

The page says which it is before you book:

- an amount on your GST return changes: it says by how much the GST changes, or
  that it stays the same, and in which period;
- only the tax differs by rounding: the cent moves to the GST account, your
  return does not change, and the [GST account check](gst-account-check.md)
  lists it under **Rounding from credit notes**.

The history of the invoice or bill keeps the same sentence. Undoing the credit
note takes the difference back with it. GST that is off from what the
difference in price carries, at the rate of the lines, by more than a cent for
each line, payment and credit, this one included, is not rounding: the books
refuse the credit and name the invoice or bill. Sending it again does not
help. The person who runs the server has to look at it.

On a supplier's bill, tax still waiting for its tax invoice, or written off, is
left as it is. A bill whose GST counted from its issue, and that would need such
a difference, is refused as not built yet.

A discount line takes no credit of its own. The credits of the lines under one
GST code are never more, together, than the invoice holds under that code with
its discounts taken off, and all the credits are never more than its total.
Take the discount off the amount you credit on the line it was given on. Say an
invoice has $1,150.00 for work and a discount line of -$115.00, so it came to
$1,035.00. To credit all of it, give $1,035.00 on the first line and nothing on
the discount. To credit half, give $517.50. The same goes for a bill.

There is no invoice or bill here for something from before your opening date.
See [a refund for something from before your opening
date](coding-bank-lines.md#a-refund-for-something-from-before-your-opening-date).

## Money paid back through a payment gateway

When the money goes back by card, or on an invoice your invoicing system sent,
record the refund on the invoice, after its credit note. While the invoice owes
money back, its page has **Record a refund**: pick the gateway clearing account
the money came out of, the day and the amount. An owner of the books can do
this. A refund recorded this way is under Payments, and **Take back** there
undoes it.

A sent invoice refunded by bank transfer is recorded the same way: record the
refund here with a gateway clearing account, then code the money out on the bank
line to that same account, not to the invoice. In another currency, code a
line of a bank account in the invoice's currency.

In another currency, the invoice gives the money up at the rate of the invoice,
so the GST taken back is what was counted on it. The gateway gives it up at the
value it is in your books, and the difference is an exchange gain or loss. If the
gateway account holds less than the refund, the rest is valued at the rate of the
day of the refund, and you are warned.

If your invoicing system later sends the same refund, that delivery is held and
nothing is booked twice.

## A supplier's credit note

A supplier's credit note is entered against the one bill it takes back: a bill
approved here, or one that was [still unpaid on your opening day](#a-bill-from-before-your-books-started-here).
Only an owner can. Open the bill and choose **Enter a
credit note**. Give the supplier's number, its date, why it was given, and the
amount with GST for each line it credits. The page shows what will be booked, and
says how much the supplier will owe you when the credit takes back money you have
paid. **Book it** asks once more.

A credit note on a bill in another currency is written in that currency. If it
reached you later than its date, give **Day you received it**: the books take it
on that day, and GST you give back is in the return for that day. Left empty, it
is the date of the credit note.

### A bill from before your books started here

Open the bill and enter the credit note the same way. If
**Opening balances** still shows the part **GST on unpaid invoices and bills**,
[settle it](opening-balances.md#gst-on-invoices-and-bills-not-paid-at-the-start)
first. A credit note takes at
most what was unpaid on your opening day: the rest was paid before your books
started here, so code its refund from the bank line. The credit comes off this
year's cost, also when the bill was a cost of last year.

A credit takes what you have not paid first. What you owe drops by it, later
payments claim only the GST that is left, and nothing already claimed changes.
A bill in another currency is credited at the bill's exchange rate.
**What will be booked** shows it: the credit comes off what you owe suppliers,
off the line's account and off the GST not yet paid.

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
choose the bill, which is listed
as due back to you. The refund changes no GST.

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

Both bills are in the same currency. Each lists the set-off under **Payments**,
with a link to the other, and below zero on the credited one. **Take back** there
undoes it on both.

Between two bills in another currency than your books', each gives up the value
it was booked at, in proportion. The difference between the two is an exchange
gain or loss, and **What will be booked** shows it before you record.

Money you paid on a line whose GST is still waiting for its tax invoice can be
credited. What that payment will claim is less by the money and GST credited,
newest payment first, and it goes into a return only with the payment it lessens.
Writing the line off afterwards writes off what is left.

While the GST of the line is written off, such a credit is not
taken: undo the write-off on the bill, enter the credit note, then write
off what is left.

## What a sales credit note does to the GST return

On the payments basis, a credit note on money not yet received takes nothing
back: GST is owed on money received. GST you owed on money received is taken back
when you refund it, in the period of the refund, in the same boxes as the sale.
That treatment is still to be confirmed with Inland Revenue.

## Undoing a credit note

A credit note entered by mistake can be undone, yours or a supplier's: press
**Undo** beside it on the invoice or the bill, then **Undo it**. Undo is for a credit note nobody else has. The
books cannot tell whether you have sent one, so leave a credit note your customer
already has, and send an invoice for the amount instead.

Undo is refused while a later credit note stands on the same invoice or bill,
after a refund or a set-off, while the GST is written off, and, where the credit
note moved GST, after a later payment. A payment whose GST a credit note changed
can be undone once that credit note is undone: the bill names it, the newest first
where there are several. A bill with a credit note cannot be voided until the
credit note is undone.

If the GST return that held the credit note is already recorded as filed, that
return stays as it was, and the undo is shown as
[an entry from a period already filed](gst-return.md#entries-from-a-period-already-filed)
is.

## Not built yet

- Setting a credit off against another invoice.
- Setting off between bills in two different currencies.
- A credit note from the system that sends your invoices. An invoice that
  arrives with one, or with a refund, is still held.
