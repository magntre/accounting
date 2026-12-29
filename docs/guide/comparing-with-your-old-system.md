# Comparing with your old system

While your old system runs beside this one, you can check each month that the
two agree. Nothing is booked, the file is not kept and no report changes.

For the GST return, see [below](#the-gst-return).

The owner of the books compares on the page, under Reports, Compare with old
system. The person who runs the server can also do it with a
[command](../operator/parallel-run.md).

## What to do each month

1. In the old system, save the trial balance to the last day of the month as a
   CSV file of at most 256 KB. If it offers a column for the month and a column
   for the year to date, you want the year to date.
2. On the page, check the day, which starts at the end of last month, and choose
   the file.
3. The first time, check the row with the headings and the columns that hold the
   account code, and the debit and credit, or the one signed amount. If the file
   has a total row, type its text and choose its column.
4. An account with the same code here is matched by itself. Choose ours for the
   others. Choose our account for earlier years' profit, and, if you hold
   foreign money, the one for unrealised exchange. If the old system holds in
   one account what these books hold in several, choose Hold accounts as one.
5. Press Compare. The columns and the matching are remembered.

After that they are folded away: choose the file and press Compare, or choose
Change it. They open by themselves, and the page says why, when the file lacks a
column or holds an account not seen before that has no account here.

## What the answer says

First come the causes: things these books know the whole of, each shown once
with the amount it accounts for on every account it touches:

- a draft bill dated by that day, in the home currency, that is complete enough
  to approve;
- an unpaid invoice or bill recorded and booked here that the old system does
  not have, only when what customers or suppliers owe then agrees;
- an entry still waiting to reach the ledger, not one it refused or holds
  differently;
- an entry dated by that day and booked after it, because the period was closed,
  unless undone since;
- bank lines to that day that are not coded yet: they account for the bank
  account, and when one other account is out by the same amount the other way it
  is named as the likely place;
- invoices held here, in the home currency, dated by that day and after the
  opening date, with no payment, credit or refund sent with them: their total, on
  the account owed to you, and the sale and any GST too where its lines add up,
  its GST has an account and your old system is out on those. One held because its number is taken, or because
  it matches no opening item, is not counted.

Income or expense of an earlier financial year counts on the account for
earlier years' profit. When that is all of a cause's amount there, the cause
says "as earlier years' profit" after it.

One is named only when it brings every account it touches closer to agreeing.
When no single one makes its accounts agree, two are named together if both
at once make every account they touch agree; at least one of the two is not an
open invoice or bill of yours. If two different pairs would do so for the same
account, none of them is named. On very large books the search for pairs stops
short, and what it has not explained is still shown.
Entries that are alike are named together, with "or" between them.
They are likely causes, not findings: they are found without the old system's
entries.
On the page each cause links to the draft, invoice, bill, journal or bank line
it names, and so does an open invoice or bill named under what is left over. One
that had money paid on it after the day says when.

One of your own unpaid invoices or bills may be hidden in what is owed by
another difference there. When what is owed differs, a sales or expense account is out by exactly
its amount, and it is the only one that fits, the page says that it may not be in the
other system.

Then come the accounts still left over, with their figure, ours, ours less
theirs and how much is not explained. Debits are positive. An account on one
side only counts as zero on the other. A row of their file that matches no
account here is listed too. When two accounts are left out by the same amount,
opposite ways, they are named together: look for one entry on those two.

Each account listed links to its lines for the month of the day you compared, so
you can set them beside the old system's. To see earlier ones, change From there. For income
and expense, the balances on that page count every year, so after a year end they
differ from the column Ours, which counts this financial year only.
Compare with old system, at the top of that page, takes you back and compares the
same file again, so that what you corrected shows. The page holds the file only
while it stays open: after a reload, choose it again.

What is left of five cents or less is listed apart with its sum. It often comes
from tax rounded on each line in one system and on the whole invoice in the
other. When nothing else differs, the page says that the two agree apart from
rounding.

If on most income and expense accounts their file has a smaller figure on the
same side, or none, and no cause explains it, the page says last that their file
may hold one month instead of the year to date. Once you have found the entries, it
says so only if they leave most differences unexplained too.

These books hold GST in two accounts, one for GST on unpaid invoices and bills.
When the old system has it in one, the page says so: Hold accounts as one fills
in the two, and Compare shows them together.

With no account chosen for unrealised exchange, the difference on foreign money
is compared by itself, and the page says so: choose an account for it and match
the old system's row for it to the same one.

A foreign account may differ only because the two systems used another rate.

Bookings that have not reached the ledger yet are not counted, and the answer
says how many there are.

## The entries behind a difference

When accounts are left over, use Find the entries behind the differences, lower
on the same page: choose the file, check the columns and choose Find the
entries. In the old system, save the entries of that month on all
accounts (often called the general ledger or account transactions) as a CSV file
of at most 2 MB, with the date, account code, debit and credit or one signed
amount, and if it offers them the description and the invoice or bill number.
The account code must be on every row: a file that gives the account as a
heading above its lines is refused. Take out any total under each account. One
total row for the whole file can stay, if you type its text.

Choose the accrual (invoice) basis, even if you pay GST on the payments basis.
These books record a sale, a purchase and what is owed on the day of the invoice
or bill. A report on the payments or cash basis dates them by the payment and
leaves out what is unpaid, so nearly everything would look different.

The page guesses the columns and says in one line what it read; choose Change to
pick others. What you choose is remembered. Dates are read as 29/12/2026,
2026-12-29 or 29 Dec 2026.

After putting something right here, press Compare: both files stay chosen until
you reload the app or sign out. A file that was saved over since must be chosen
again, and the page says so.

For each account left over, the page first says how much of its difference the
entries explain. What is left can come from before this month: compare the month
before. Then come the entries that did not pair: here only, in the old system
only, on another account, with another amount or on another day, each with what
to do. Ours link to the invoice or bill, or else to the account's lines. An
account lists 50; put those right and compare again to see the rest.

A day on which one line on one side equals several on the other is counted as
the same, and the page says how many such days there were.

When a payment moves GST from your unpaid GST account to your GST account and
you hold the two as one, the move comes to nothing and is not listed, unless
their file shows both halves of it.

## The GST return

Once for each return period, under GST return lower on the same page, choose the
period and type the boxes of the old system's return. Give boxes 5, 11 and 15.
Boxes 6, 9 and 13 count as zero if you leave them out. The calculated boxes 7, 8,
10, 12 and 14 sit under Calculated boxes and are compared only if you give them.
A refund in box 15 has a minus.
The periods offered are those not recorded as filed here, up to the one now
running; the page starts at the latest that has ended. The person who runs the
server can also compare with a [command](../operator/parallel-run.md).

Our figures are those a [preview](gst-return.md) would show now before you
choose anything about earlier items. You cannot choose them here: one that a
preview leaves to you is listed as not in our boxes. No preview is kept and
nothing is recorded. A period already recorded as filed here is
refused.

After a supplier's credit note moves money you had already paid from one bill line
to another, box 11 counts that money twice, as
[credit notes](credit-notes.md#a-suppliers-credit-note) explains. Look for one
when box 11 differs from your old system's.

Each box that differs is listed; those out by five cents or less are set apart.
When one differs by more, the entries in our boxes follow, each with its date, GST code, amount
and GST, to set beside the old system's list. Whether or not a box differs, the
answer says what our boxes leave out, when there is any:
bank lines not coded, earlier entries in no recorded return, bookings not yet in
the ledger, and purchases without a tax invoice, whose GST is not claimed.
