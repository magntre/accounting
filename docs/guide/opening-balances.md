# Opening balances

**Opening balances** are what each account held on the day before you start
keeping the books here: money in the bank, loans, GST owing and so on. You enter
them once, by [typing them](#type-them-in) or from a CSV file.

[Set up your chart of accounts](chart-of-accounts.md) first.

## Choose the date

The balances are those at the end of one day. If you will bring in bank
transactions from 1 April, use 31 March. If you have already added a bank
account, the date has to be the day before the first day of its lines.
**Check file** refuses a date that does not fit, and nothing is booked.

## Type them in

For a short list you need no file:

1. Open **Settings**, then **Opening balances**, and set **Balances as at the end
   of**.
2. Press **Type the balances here instead**.
3. Fill in **Debit** or **Credit** for each account that has a balance, and leave
   the others empty. Income and expense accounts are folded away under **Income
   and expenses**.
4. A US dollar or euro bank account also has a box for what the money was
   [worth in New Zealand dollars](#money-in-us-dollars-or-euros).
5. As you type, the debits and credits are added up under the boxes, with a
   foreign amount counted at what it was worth. Commas between thousands are
   fine.
6. Press **Check balances**, compare what is shown, then press **Book opening
   balances**, as [for a file](#check-and-book).

Money in another currency on any other account, such as money owed to you, goes
in by file. What you type is not kept if you leave the page before booking, so
you are asked before it is dropped.

## Make the file

The first row must be `code,debit,credit`, with one row for each account that has
a balance (money in another currency needs
[two more columns](#money-in-us-dollars-or-euros)):

```
code,debit,credit
100,2500.00,
200,,375.00
300,,2125.00
```

Put each amount on one side only. In short, a **debit** is what the business has
or has spent, and a **credit** is what it owes, what the owners have in it or
what it has earned. So money in the bank is a debit and a loan is a credit.

Write amounts without a currency sign or commas, such as `1234.50`. The code must
be one in your chart. Empty rows, including those a spreadsheet saves as `,,`, are skipped.

## Money in US dollars or euros

For a US dollar or euro bank account, add two columns, `currency` and
`home_value`:

```
code,debit,credit,currency,home_value
100,2500.00,,,
190,1000.00,,USD,1600.00
300,,4100.00,,
```

- `debit` is what the account held, in its own currency.
- `home_value` is what that was worth in New Zealand dollars **in the books you
  are moving from**. Nothing is worked out from an exchange rate.
- Leave both new columns empty on every other row.

[Add a bank account of US dollars or euros](bank-accounts.md#us-dollar-and-euro-accounts)
first. A [payment gateway](payment-gateways.md)'s account that held US dollars or
euros is entered the same way, with one row for each currency, once you have
chosen it for the gateway. With other headings, or in the boxes, the page asks
about it instead, as below. So are money owed to you and money you owe in another
currency, on the accounts for those, one row for each currency. A balance on the
unusual side, such as an overdrawn account, cannot be entered yet in another
currency.

**Check file** also shows lines on the foreign exchange clearing account that are
not in your file: for each currency, the total in that currency and the same
total in New Zealand dollars. They keep each currency's side of the books even.

## Bring in a trial balance

You do not have to retype a trial balance from the old system. Save it as CSV,
choose it under **Balances file (CSV)**, and say which columns to read:

- the row with the headings, so that title rows above it are skipped
- the account name, if the file has one. A code your chart also has, under
  another name, is listed for you to check.
- the account code, and either a debit and a credit column or one amount column,
  where a minus or brackets mean a credit
- the total row, if there is one. It is not booked, and the rows read must add up
  to it.
- an account of yours for each code that is not in your chart. No account is
  made for you. Two old accounts may go to one of yours: their amounts are
  added together.

The page shows what it has read before anything is checked. A row with no amount
is left out.

An account of yours that holds US dollars or euros is asked about on the page:
how much of that money was in it on the date. The amount in your file is taken
as what it was worth in your own currency, and the page shows the rate that
follows from the two. A rate more than 10% from the one in **Exchange rates** is
pointed out, not refused. Such a balance cannot be below zero.

A [payment gateway](payment-gateways.md) can hold US dollars or euros that an
old trial balance shows only as one figure in New Zealand dollars. If such money
is brought over as New Zealand dollars, the payout that sends it on later does
not come out right. So choose the gateway's account first, under **Settings**,
then **Payment gateways**. For each such account with a debit balance, the page
asks whether it held US dollars or euros on the date. If it did, give how much
of each, and what that was worth in New Zealand dollars. The rest of the balance
stays in New Zealand dollars. This is asked for a file read by its own headings
and for balances typed on the page, not for a file with our headings, which says
the currency itself.

Two old accounts in different currencies cannot go to the same account of yours,
since their amounts are not the same money. A Currency column, if your file has
one, is read for this.

## Check and book

1. Open **Settings**, then **Opening balances**.
2. Set **Balances as at the end of**.
3. Choose your file under **Balances file (CSV)**.
4. Press **Check file**. Nothing is booked yet. You see each line that would be
   booked.
5. Compare the lines with the figures you started from.
6. Press **Book opening balances**.

If debits and credits differ, the page says by how much and adds that amount to
the **Opening balances** account, so that the two sides agree. A large difference
usually means a row is missing or wrong, so look before you book.

A booked entry cannot be changed. If it is wrong, or the figures from your old
system change later, you correct it with a second entry: see below.

Straight after you book, the page usually says **Not yet sent**: the entry is
saved and is sent by itself, which may take up to ten minutes. Press **Look
again** until it says **Booked**. If it says **Refused by the books** or **Differs from the books**, or that the entry
will never be sent, tell the person who runs the server.

## Correct the opening balances

The owner of the books can do this. Under **Settings**, **Opening balances**,
press **Correct the opening balances**. You need your authenticator app.

1. The page shows each figure as booked. Type over what has changed, add a line
   for an account that had no balance, or read a file. A file replaces every
   line, so an account that is not in it goes to 0.00.
2. Press **Check changes**. You see only the accounts that change, with what
   they held, what they will hold and the difference. Nothing is booked yet.
3. Say why, type the code from your app and press **Correct the opening
   balances**.

The entry that cancels the old one and the new entry are saved, and go to the
books by themselves, which may take up to ten minutes. Both are dated as the
same day. Nothing is removed, and the page keeps who corrected them, when
and why. The date can be changed only while nothing else is booked.

The check also tells you about US dollar or euro money that an account would no
longer hold, a difference left on Opening balances, unpaid invoices and bills
carried in, bank reconciliation records that will no longer agree, and a year
marked as final. These do not stop you.

Some things do, and the page says what to do first:

- The books are locked through the opening date. Open them under **Settings**,
  **Close the books**, or put the difference right with a journal instead.
- An account in US dollars or euros has later entries, and your correction would
  change what it held. Take the coding of those entries back, correct, then code
  them again.
- The GST on unpaid invoices and bills was moved because of the figures you are
  changing. Take that move back first.

## Invoices and bills not paid at the start

Enter the invoices you have sent and the bills you have received by your opening
day that were not paid yet, so that a bank line can later pay them. A billing
system that sends only paid invoices will not bring them by itself. Where your
billing system will report its payment, use the billing system's number. Your opening
balances already hold the amounts, so nothing is posted to the ledger. Enter them
after the opening balances:

1. Open **Settings**, then **Unpaid invoices and bills**.
2. Choose a CSV file: your old system's list of what is unpaid, or one made
   from the template on the page, with the columns below.
3. Press **Check file**. Nothing is saved yet. The page says how many are new and
   puts what will be saved with this file, including what you saved before,
   beside your opening balances. So a long list can go in as several files. A
   difference does not stop you, but look for a missing or wrong row first.
4. Press the **Save** button.

For only a few, press **Type one by hand** instead. Say whether it is an invoice
or a bill, and enter its number, customer or supplier, date and lines. Each line
takes an account, the amount still unpaid with GST, and, if you were registered
for GST on that date, a GST code and the GST in the amount. A bill line with GST
also asks whether you hold its tax invoice. In another currency each line also
takes what it was worth in New Zealand dollars in your old books. Press **Check
it**, then **Save**. It is checked and compared with your opening balances the
same way as a file.

Lower on the page, **Saved already** lists what was unpaid at the start, both what
you have entered and what your billing system sent, and puts it beside your
opening balances. It shows 200 invoices and bills at a time, with a button for
more. The figures above the list count them all, and printing includes them all.
If a row is wrong, press **Remove** on it, then enter it
again, by hand or from a file. **Enter it again** fills the form with what was
removed, so you only change what was wrong. One with a payment on it, with a
credit note, or that your
billing system sent stays. For a paid one, undo the payment first. If a file is refused because a number is saved already
with other details, **Show the saved one** takes you to it.

| Column | What to write |
|---|---|
| `kind` | `invoice` for one you sent, `bill` for one you received. |
| `number` | Its number. Rows with the same kind, customer or supplier and number are one document. |
| `party` | The customer or supplier. |
| `date` | Its date as `2026-03-12`, not after the opening date. |
| `account` | The code from your chart of what was sold or bought, not a bank account or one with a special use. The one exception is the account where your billing system's invoices are booked (`sales`). |
| `code` | The GST code, such as `standard_sale` or `standard_purchase`. Empty if you were not registered on that date. |
| `gross` | The amount still unpaid, with GST. |
| `tax` | The GST in that amount. Empty where there is none. |
| `supply_info` | On a bill line with GST, `held` if you have its tax invoice, `not_held` if not. Otherwise empty. On the invoice basis, which cannot be chosen yet, only `held` is taken. |
| `due_date` | Optional: the day it is to be paid by. |
| `currency` | Optional: `USD` or `EUR`. Empty for New Zealand dollars. |
| `home_value` | With `currency`: what the line's `gross` was worth in New Zealand dollars in your old books. |

The last three go after `supply_info` in the first row, in that order; the last
ones may be left out. The page has a second template with a US dollar example.

### A list from your old system

A file with other headings can be read as it comes, one kind at a time. Say
whether it lists invoices you sent or bills you received, and which columns hold
the number, the customer or supplier, the date and the amount still unpaid with
GST. Rows with the same number and name are one document. If there is a total
row, name it: it is not saved, and the rows must add up to it.

- One account is chosen for the whole file. For a list that needs more than one,
  split it, or use our headings.
- If you are registered for GST, choose the code to start with and change any
  that differ, such as a sale overseas. The GST itself is read from the file.
- For an invoice or bill that is partly paid, the GST is the part inside what is
  still unpaid. Many lists give the GST of the whole invoice: change it in the
  file, or type that one by hand.
- For each bill with GST, say whether you hold its tax invoice. Nothing is
  chosen for you; one button answers for all that are left.
- Where every date could be read day first or month first, the page asks which.
- A row in another currency is not read this way. Type it by hand, or use our
  headings.

After **Check file** the page says, for what you are owed and what you owe, how
much the total is over or under your opening balances.

## GST on invoices and bills not paid at the start

This is for books that return GST when money is paid. The GST of an invoice or
bill that was unpaid on your opening day is then not owed or claimable yet, so it
belongs on the account for GST on unpaid invoices and bills, not with the other
GST. Your old books may have held it all in one account.

[Enter your unpaid invoices and bills](#invoices-and-bills-not-paid-at-the-start)
first. If the
GST on them is not what your opening balances hold on that account, **What waits** in the
**Summary** shows **GST on unpaid items not settled**,
and **Opening balances** has a part called **GST on unpaid invoices and bills**.
Until it is settled, those with GST cannot be paid or credited. An owner of the
books settles it:

1. Open **Settings**, then **Opening balances**.
2. Check that every unpaid invoice and bill has been brought in.
3. Answer whether the GST on them is already in the opening balance of your GST
   account. Accounting programs usually keep the GST of unpaid invoices in the
   GST account, so for figures brought over from one the answer is usually
   **Yes, move it from there**. For a list written by hand it is usually **No,
   take it from Opening balances**. The page shows what each answer leaves on the
   accounts.
4. Press the **Move** button, which names the amount.

The entry is dated your opening day. **Yes** moves money between the two GST
accounts, so their total does not change. **No** puts the GST on the account for
unpaid invoices and bills and leaves your GST account as it is.

Chose the wrong answer? Press **Take the move back** on the same page, then answer
again. A second entry cancels the first; nothing booked is removed. While the
books are locked through the opening date, the page says so and books neither.

Where the books do not say which account is which, the page says what to set
instead of showing the button.
