# Opening balances

**Opening balances** are what each account held on the day before you start
keeping the books here: money in the bank, loans, GST owing and so on. You enter
them once, from a CSV file.

[Import your chart of accounts](chart-of-accounts.md) first.

## Choose the date

The balances are those at the end of one day. If you will bring in bank
transactions from 1 April, use 31 March. If you have already added a bank
account, the date has to be the day before the first day of its lines. **Check
file** does not test this; **Book** does, and books nothing if the date is wrong.

## Make the file

The first row must be `code,debit,credit`, with one row for each account that has
a balance:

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
be one in your chart. A balance for a US dollar or euro bank account cannot be
entered yet. Delete empty rows that a spreadsheet leaves as `,,`.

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

A booked entry cannot be changed. If it is wrong, the person who runs the server
can reverse it, and you then enter the balances again.

Straight after you book, the page usually says **Not yet sent**: the entry is
saved and is sent by itself, which may take up to ten minutes. Press **Look
again** until it says **Booked**. If it says **Refused by the books** or **Differs from the books**, or that the entry
will never be sent, tell the person who runs the server.
