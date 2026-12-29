# Held invoices

When another system sends a sales invoice that the books cannot take, it is
**held**: it is not in your figures until it is booked or dismissed.

1. Open **Sales**, then **Held**.
2. Invoices are listed under the reason they are held. Where a payment gateway
   has no account, the reason names its code and currency, and its link opens
   **Payment gateways** with both filled in. Press **Decide** on one.
3. Write a **Note** of one line saying what you checked. Both choices need it,
   and it is kept with your name. For an invoice dated in a closed period the note
   is already filled in, and you can change it.
4. Choose one:
   - **Try to book it**, once what was missing has been added. An owner gives a
     [payment gateway](payment-gateways.md) its account, and chooses a missing
     account role under **Settings**, **Chart of accounts**. For anything else,
     ask the person who runs the server.
   - **Dismiss**, to set aside what is held, so that it is not booked. What is
     already in your books stays as it is. A changed copy of an invoice that was
     never booked is not booked by itself: it is held again and says that you
     left it out before. Book it only if this sale is not in your books yet, for
     example from a bank line. Where the invoice is already booked, dismissing
     leaves out the change and the invoice stays in your books as it was.

An invoice in US dollars or euro is held while there is no exchange rate for the
day it was billed or paid, or for one of the few days before it. Once you have added the rate
([exchange rates](exchange-rates.md)), press **Try to book it**. One paid in another currency than its own stays held.

An invoice is also held when its number is already used, including by an
invoice you listed with your opening balances.

An invoice is held too when it, or a new payment on it, is dated in a closed
period. It is booked on the first open day and keeps its own date for GST. Press
**Decide**, then **Book it on** that day. To book all of those shown together,
press the button above them, which says how many and on which day. The note
above it is kept for each.

An invoice whose entry the ledger refused is held as well. It is not booked yet
and its payments wait with it; the **Refused bookings** page says why. Once that
is put right, press **Try to book it**. It cannot be dismissed, as its sale was
already taken in: either book it, or leave it out of the books as below.

If it should never be in your books, and no payment, credit note or refund is
recorded on it, press **Leave it out of the books** and say why. Nothing is
booked and nothing is owed on it. It is no longer counted or listed as refused,
and its page says who left it out and why. If the system that made it sends a
changed copy, or one with a payment, that copy is held for you to decide; press
**Try to book it** on it to take the sale, as first sent, into your books after
all. A change to the sale itself then stays held, as for any booked invoice. A
copy that only says the unpaid sale was cancelled needs nothing from you.

If a held invoice is itself wrong, correct it in the system that made it. The
corrected copy is taken in when that system sends it, without pressing anything,
unless you dismissed the invoice.

That is different for an invoice already in your books. A new payment for it is
booked as usual. A change to the invoice itself, or to a payment already booked,
is not applied by itself: it is held for you to decide, and your figures stay as
they were. You can put some of these right yourself, and then **Dismiss** the
held one. Look at the invoice first, and enter only what
is not on it yet:

| Why it is held | Before you press Dismiss |
|---|---|
| It was changed, and only its total went down | [Enter a credit note](credit-notes.md) for the difference on the invoice |
| A payment is no longer on it, the sale was cancelled and the money went back | Enter a credit note for the whole invoice, then record the refund on it |
| It has a credit note or credit applied | Enter the same credit note on the invoice, and record the refund if money went back |

A further change holds it again, still compared with the first version.

**Dismiss** also leaves out every payment in what is held that is not in your
books yet. The held page says how many before you press, and the invoice's page
then lists each under its payments: the amount, its date, who left it out, when
and the note. Later copies are taken without that payment, and other new payments
are booked as usual. If it comes again with another amount or date, the invoice
is held and names it: **Try to book it** books what is new, and **Dismiss** leaves
it out again.

A payment left out by mistake can be booked afterwards: on the invoice's page,
press **Book it after all** beside it, then **Book it**. It is refused when the invoice now owes less than the payment,
or when what stopped it in the first place, such as a missing account for a
payment service, is still so. If its day is in a closed period, the button offers
the first open day instead. A later copy that no longer carries that payment is
held, as for any other booked payment that is gone.

For any other change there is nothing to enter by hand yet. A total that went up,
or a payment that is gone while the customer still owes, stays as it was.

## Invoices from before your books started

A sale billed on or before the opening day, and paid after it, is held when no
open invoice listed with your opening balances matches it. This is usual when
your billing system sends an invoice only once it is paid.

**Book only sales your old system never had.** One it did count is in your opening
balances already, as money owed to you. Booking it here would count it twice.

For a sale the old system never had, press **Decide**, then **Book it on** the day
after the opening day (or the first open day, if that day is closed). Each sale
counts from that day, only payments dated after the opening day are booked, and
GST on the payments basis falls due with each payment. Several shown together can
be booked with one press.

For a sale the old system did count,
[add it as an open invoice](opening-balances.md#invoices-and-bills-not-paid-at-the-start) in **Settings**, **Unpaid
invoices and bills**, with the same number and what was still owing on the opening
day. Then press **Book it on** as above: its
payment is taken against that invoice, also where it came through a payment
service, and no sale is booked again.

**Dismiss** it only if its payment is already in the books some other way.

- Where an open invoice has the same customer and amount, or a number that
  differs only in spaces or capitals, the page warns you and leaves it out of the
  press. If it is the same sale, remove the open invoice in **Settings**,
  **Unpaid invoices and bills**, add it again with the same number and the amount
  still owing, then press the button.
  The warning goes once the number, currency and amount match and nothing is
  paid or credited on the open invoice, whoever it names.
- An open invoice with the same number, currency and amount still owing, and no
  payment or credit on it, is taken as this sale even where it spells the
  customer differently: the page then says whose it was.
- An open invoice with exactly the same number but another amount or currency, or
  with a payment or credit on it, stops the press, as do two that fit. The page
  says what differs: remove the open invoice there, add it again as it should be,
  then press again.
- A sale part paid before the books started stays held: nothing is guessed. Add
  what is still owing as an open invoice with the same number. Then press **Try to
  book it**: the payment is taken against it.
- It is not booked where the GST would belong to a period before these books,
  which is the case on any basis but the payments and invoice bases. Ask Inland Revenue, or
  your accountant if you have one, how to book the money, and dismiss the held
  invoice.

To have the sale count in the year it was billed, list it with your opening
balances as an open invoice before the opening day; the payment then meets it.

A sale that was billed and paid up to the opening day is left to your old system.
The page says how many, with a list, and asks nothing.
