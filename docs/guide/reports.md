# Reports

The reports are under **Reports** in the menu. Each can be printed with **Print**
and saved with **Download CSV**, which a spreadsheet can open.

| Report | What it tells you |
|---|---|
| Profit and loss | Income less expenses between two dates |
| Cash in and out | Where the money went each month, and what was left |
| Balance sheet | What the business has and owes, on one day |
| Trial balance | Every account's balance on one day, debits against credits |
| Owed by age | Who owes you and whom you owe, by how late |
| Bank reconciliation | One bank account on one day: the books against the statement, and why they differ |
| Year-end figures | The boxes of the IR10 for one financial year, from the books |
| Currency position | What you hold and owe in other currencies, and the gain or loss at a day's rate |

## Show one

1. Open the report.
2. Set **From** and **To**, or the single date, and press **Show**.

On **Profit and loss** you can tick **Compare with a year earlier**, and on **Balance
sheet** you can tick **Compare with the last balance date**. Press **Show** again
after ticking.

On **Profit and loss**, tick **A column for each month** to see each month and then the
total, for at most twelve months. It is not shown beside a year earlier, so
ticking one unticks the other. Scroll the table sideways when it is wider than
the screen. A month the dates cover only in part is headed by its days. It
prints on a landscape page, and the downloaded file has the same
month columns.

In the first three reports, choose an account's name to see the entries behind
its figure.

Something with no due date is owed but never counted as overdue. **Owed by age**
still needs a place for it, so it ages it from its own date. The page says so
under the report, and the downloaded file in the note of its row.

**Owed by age** shows 200 invoices or bills of a list at a time, with a button for
more and a line saying how many are shown. A name's figures and the total count
all of them, shown or not, and printing includes them all.

## A statement for a customer

On **Owed by age**, press **Statement** beside a customer's name to see the
invoices they still owe on at that day, with what has been paid on each, what is
owing and what of it is overdue. **Print** it, or save it as a PDF from the print
window, and send it yourself. The books send nothing.

No statement is made while one of their invoices, or a payment on it, is not in
the books, or while the books have refused any booking: the page says which, so
that you can sort it out first. Money received
that is not yet matched to an invoice is not taken off, so look at your bank
lines before you send it. The page also says when what all customers owe does not
match the books: see why on **Owed by age** first. Two customers with exactly the same name
are one customer on this page, as on **Owed by age**.

## Year-end figures

**Year-end figures** fills the boxes of the IR10 for one financial year, as far
as the books can. It opens at the last year that has ended. Where the opening
balances are dated on that year's last day or later, it opens at the current year
instead, and says that the year has not ended. To see another, give its last day as **Year ending** and press
**Show**. Nothing is booked, no tax is worked out and nothing is sent to Inland
Revenue: you copy the figures yourself, or give them to your accountant.

### Figures you type

The books cannot work out exceptional items (box 26), tax adjustments (28), tax
depreciation (52), untaxed gains (53), money received for fixed assets sold or
scrapped (55), loss on disposal (59) or Investment Boost assets (60). Under the
boxes, choose the box, say what the figure is, write the amount and press **Add
line**. A box is the sum of its lines, and **Lines** beside it shows them. A line
is never edited: **Remove** it and add it again. Only box 28 takes an amount
below zero. A year takes at most 500 lines, removed ones counted.

Boxes 54 (additions), 56 (dividends) and 57 (drawings) are filled from the
books. In a year that holds imported figures, or in which the books were started
part way through, they are not: type them.

An exceptional item, such as the sale of a business or a large claim, is usually
in the books already, in one of boxes 2 to 24. So a line for box 26 also names
the account it comes out of: type the part of that account that is exceptional.
It leaves the account's box, and boxes 11 or 25 with it, and goes to box 26, so
box 27 stays the profit. No more than the account holds can be taken out. Inland
Revenue asks for box 26 only where the exceptional items together are more than
5% of turnover.

Box 27 is box 11 less box 25, plus box 26. Box 29, the taxable profit, is box 27
plus box 28, and is filled once box 28 has a line. Where there is nothing to
adjust, add a line of 0.00 that says so.

Before you trust the boxes, [give each account its report line](chart-of-accounts.md#give-each-account-its-report-line).
An account with none is counted in a general box, so another box can read 0.00
when it should not.

**Empty is not zero.** A box that reads **Not filled** is one the books cannot
work out, and the page names them all at the top. Work those out yourself:

- boxes 26, 28, 52, 53, 55, 59 and 60 until you type them, and box 29 until box
  28 has a line
- boxes 54, 56 and 57 as well until you type them, in a year that holds imported
  figures, or in which the books were started part way through

The other boxes hold what the books hold. A tax return may need some of them
adjusted, and closing stock and the non-deductible part of entertainment are not
worked out for you.

If an account with figures has no report line chosen, a red notice at the top
says how many and links to **Settings**, **Report lines**. Choose those first:
until you have, boxes may be wrong, also one that reads 0.00. Depreciation
taken off a fixed asset is not listed for checking when the whole of the other
side of the entry is on accounts with the depreciation line.

Read **Look at these first** before copying anything: it names the accounts whose
figures may need checking, and why. Where the books start inside the year it gives
the day, and says whether income and expenses before it are still to be added, or
are already in the boxes from the opening balances. It says how
many bank lines dated up to the end of the year are not coded yet, earlier ones too,
since their money is not in these figures. It also
names the vehicle, plant, furniture and other fixed asset accounts of a report
line that has no depreciation booked in the year; where one account of a line has
some, the others on it are not named. Press **Accounts** beside a box for the
accounts behind it, and an account's name for its entries. **Print** prints what
is on the screen, and **Download CSV** has every box with its accounts.

### Mark the year final

When you have used a year's figures, for a return or for your accountant, you
can keep them as they are. At the foot of the page, add a note if you want one,
such as when you sent them, and press **Mark this year final**. Only an owner
can do it.

It does not close the books and nothing is locked: a booking in that year is
still taken. The page then says whether any box has changed since, and for each
that has, what it held then, what it holds now and which accounts moved. It
also names a box whose figure is the same but whose accounts have changed, as
when money was moved from one of them to another.
**Download CSV** beside a version gives the figures as they were, and says on
each line when and by whom they were marked final.

You cannot mark a year final before it has ended, while an account with figures
has no report line, or while a booking up to the end of the year is not in the
ledger. The page says which. If one of the checks does not agree, it says so
beside the button and keeps that with the figures.

Marking the year final again keeps a new version and the earlier ones stay. If
you marked it by mistake, press **Take back**. The version stays in the list,
and the latest one not taken back is the one compared with.

Once a year is marked final, you are told when a date falls in it or before
it: "The year to 31 Mar 2026 is marked final. Booking on this date changes its
figures." You see this:

- on the forms for an invoice, a bill, a credit note, a refund, a payment made
  another way, a set-off, a journal, opening balances and a typed unpaid
  invoice or bill, and on a bank line as you code it;
- on the screens that approve a draft bill or invoice;
- as you undo a credit note or a journal, or take back a coded bank line, a
  payment made another way, a refund or a set-off.

It goes by the day the booking will land on, so a credit note goes by the day
you received it, and a booking moved to a later day goes by that day. It does
not stop anything, and you can book as before.

## The general ledger

To take every entry of every account to your accountant, open **Profit and loss**, show
the dates you need and choose **Download general ledger (CSV)**. The file lists
each line by date, with its account, description, contact, document, debit and
credit. It covers the dates shown and has no opening balances: download the
**Trial balance** of the day before for those. Read the **note** column
before relying on it: it says if the figures are not final, if something is still
waiting to be booked, and that the accounts were read one after another.

A large file takes a while: the link says **Preparing the file…** until it
arrives. A file holds at most 250,000 lines, and so do the downloaded entries of
an account. For more, show shorter dates and download each in turn. If a file
cannot be made, the page says why.

## Closed books

A report whose last day is within [closed books](closing-the-books.md) says
**The books are closed through** that day, under its title and in the downloaded
file. Such a report does not also say that the figures may still change, unless
they rest on an exchange rate or an imported file, and then it says which. The
books can be opened again, so this is not the same as **Final**, which a report
says only when the ledger takes no more entries for its days. A report that runs
past the closed day still says its figures may change.

GST on bills and invoices that are not paid yet, when GST is returned on
payments, is on its own balance sheet line: **GST on unpaid bills and invoices,
not claimed or owed yet**.

## Money in other currencies

The balance sheet shows an account in another currency at the rate of its date,
on its usual line, and lists each one under it with its own amount, what the
totals hold for it and the rate used. **Unrealised exchange difference**, under equity, is what that
rate makes of the money compared with what it was booked at. Nothing is booked:
it moves with the rate until the money is paid out or exchanged.

The rate is the one the books keep for that day or the last few days
before it. If a currency has none, the sheet lists every other-currency balance
below, outside its totals, and shows what they were booked at on the exchange
clearing account. The page says which date lacks a rate, with a link to
[Exchange rates](exchange-rates.md), where an owner adds it. With a comparison,
each date is taken on its own, and where either holds money that cannot be
converted, no change is shown. A sheet with money in another currency may still
change, even when the ledger takes no more entries for its date, since a rate
can be added or corrected later. The downloaded file says which rate each
balance took.

**Currency position** lists each account in another currency, and what is owed
to you and by you in each: the balance, the NZ dollars it was booked at, the
exchange rate of the day with its own date and source, what it is worth at that
rate, and the gain or loss between the two. Nothing is booked and no tax is
worked out. A currency with no rate for the day or the few days before it stops
the whole report. [Add the rate](exchange-rates.md), or choose another day.

## Cash in and out

Under Reports, Cash in and out shows the money in your bank accounts, credit cards included: what there was
at the start of each month, where money came from, where it went, and what was left at the end. Each line is
the account on the other side of a bank transaction; press its name to see all the entries of that account.
Those include entries where no money moved, such as an invoice not yet paid, so their sum can differ from the
figure here. Money in is what your accounts received and money out is what they paid. Where one transaction has
amounts both ways, such as a sale paid out less a fee, all of it is on the side the money went, and the fee is
shown there with a minus. A paid invoice or bill is listed under money owed to you or by you, not under its
sales or expense account. A transaction you undo comes off
where it was; undone in a later month, that month shows it there with a minus.

Only booked money is here. When bank lines of the period are not coded yet on
accounts in your books' currency, held ones and ones whose coding you took back
included, the page says how many and links to Lines to code. Lines you left out,
and lines of accounts in another currency, are not counted.

Money moved between your own accounts is in neither total. It has a row of its own only when it left one
account in one month and reached the other in a later one, or when it went to or came from an account in
another currency. Money held in another currency is not in the figures, and the page names the currency. An
imported year has no entries, so it cannot be shown.

## Sales and spending by name

Under Reports, Sales and spending adds up every income account by customer and every expense account by
supplier, for the period and for the financial year up to the end of the period. The name comes from the
contact on the bank line, invoice, bill or credit note behind each entry. “No name” is money booked
without one, such as a journal written by hand. Money the books hold in another currency is not in the
totals, and the page names the currency. An imported year has no entries, so it cannot be shown.

## Bank reconciliation

Do this at the end of a month, with the bank's statement beside you.

1. Open **Bank reconciliation** and choose the bank account.
2. Set **At the end of** to the last day of the statement.
3. Type the **Balance on the statement**, with a minus sign when the bank is owed,
   and press **Show**.

Left empty, the balance is the bank feed's, when the feed gave one for that very
day, and the page says so. An account in another currency is compared in that
currency.

The page shows the balance on the statement, the balance in the books and the
difference, then each thing that makes up the difference, such as a bank line not
coded yet, or a journal on the account that the bank never saw. **Adds to the
difference** is what the item adds to the statement's balance less the books'.

**Not explained** is what is left. When it is not 0, the page says what may cause
it, such as days missing from the bank lines or a wrong opening balance. A
transfer between two of your accounts in one currency is booked on each side on
that side's own date, so one that crosses the end of a month is in neither
account's list.

Press an item's details to deal with it: it opens the bank line, Refused bookings,
or the account's entries for that day.

The report is worked out each time you open it, and booking is never part of it.

### Recording that you checked it

When the day is over, every bank line up to it is coded and booked, no entry differs from
its line and nothing is left **Not explained**, press **Record as reconciled to** the balance. It notes the
balance, the day, your name and when you pressed it. It closes and locks
nothing. Where the statement and the books differ and you have explained why, the
page gives the amount of the difference and what the books hold, both beside the
button and on the record.

The report for that day or a later one shows the latest record. It says when the
books or the bank lines up to the recorded day have changed since, so you know to
check again. **Take this record back** when you recorded it by mistake; the one
before it then shows. A record taken back is kept, and is no longer shown.

## Check what is not in them

A line that is not [coded](coding-bank-lines.md) is in no report's figures. Profit
and loss, Balance sheet and Cash in and out say how many such lines there are, with
a link to **Lines to code**, and Bank reconciliation lists them. Profit and loss
counts the lines of its period, the Balance sheet all up to its day, and both count
accounts in every currency. Neither says it for figures that come from an imported
file. Cash in and out counts its period's lines on accounts in
your books' currency. Lines you left out are not counted.

A report does say when bookings are still on their way or were refused. The CSV
says it in its **note** column, also when there is nothing else to list: the file
then has one row with only the note.

## A refused payment

**Owed by age** leaves off an invoice that other payments and credit notes cover
in full, even when one payment from the system that sends your invoices was
refused. **Refused bookings** still lists that payment. One you have marked as
dealt with is no longer shown as missing from the books: the invoice's page says
it was not booked from that payment, with your note.

## Something the books did not take

**Owed by age** follows what is booked. An invoice or bill the books refused is
owed by nobody there: it is named above the list with its amount and left out of
every figure. A bill or invoice you voided, where the books refused the reversal,
is still counted and says so, because they still hold it. Its own page says the
same. **Refused bookings** says why and what to do.

## Booked later

Something dated in a closed period is booked on the first open day, so the
balances of a day before that do not have it, and a payment coded so does not yet
lower what **Owed by age** shows as owing. The downloaded file of
**Balance sheet** and of **Owed by age** lists what is dated on or before the
report's date and booked after it, with both dates: on the balance sheet for
each bank account, and on owed by age for what is owed to and by you. Bookings
still on their way are listed too, refused and conflicted ones are not.

An amount there has the sign of the figure it would add to: money into a bank
account, or more owed to or by you, is positive.

## Who was paid, in the downloaded entries

The downloaded entries of an account have a **contact** and a **line note**
column. They hold who was paid and the note kept with a coded line, and are empty
where none was given.
