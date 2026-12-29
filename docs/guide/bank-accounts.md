# Bank accounts

Add each bank account and credit card of the business, so that its transactions
can be brought in. [Set up your chart of accounts](chart-of-accounts.md) first:
the chart needs one account for each bank account. Use an `asset` account for money you
hold and a `liability` account for a card you owe on. Accounts the books use for
something else, such as GST, money owed to or by you, or payroll, are not
offered.

## Add an account

1. Open **Bank**, then **Bank accounts**.
2. Press **Add a bank account**.
3. Choose the **Account in the chart** and give it a **Name**.
4. Choose the **Kind**: everyday or card, on call, or term deposit.
5. Leave **First day of its lines** empty if you have entered opening balances
   or already added a bank account. Give a date only for your first account when
   there are no opening balances, or they have been reversed: the date of the
   first transaction you will bring in.
6. Set up the columns, as below, and press **Add account**.

## Tell it what the bank's file looks like

Download a CSV file of transactions from your bank's website. Each bank writes
it a little differently, so you say once which column is which.

1. Under **Pick the columns from one of the bank's CSV files**, choose your
   file. It is read in your browser and is not sent or kept.
2. Check **Row with the headings**.
3. Choose the **Date column** and how **Dates are written**.
4. Under **Amounts**, say whether the file has them **In one column** or in two.
   In one column, choose the **Amount column**: money going out must have a minus
   sign. In two, choose the **Money in column** and the **Money out column**: each
   line fills one of the two. Money out may be written with a minus sign or
   without, but the same way through one file: a file where only some lines
   have it is refused, so money that came back goes in the money in column,
   without the minus. A zero beside an amount counts as empty. Where all money
   out has a minus, a refund written there looks like any other line, so look
   for refunds when you check a file.
5. Look at **How the first rows are read**: each date with its year, and each
   amount with `+` for money in or `−` for money out. If a sign is the wrong way
   round, the columns are swapped.
6. Tick at least one of the **Details columns**, such as payee and reference.
   You can tick up to 10.

Choose how **Dates are written**: day first, such as `01/04/2026` or `1/4/26`,
month first, such as `12/29/2026`, or year first, such as `2026-04-01`. The parts
may also be separated by `-` or `.`; a year of two digits is read only with `/`,
as 20yy. **Add account** adds nothing while a date or amount in the file you
picked cannot be read. A file without a row of headings cannot be used. To change
the columns later,
press **File columns** beside the account.

## US dollar and euro accounts

When adding the account, choose **USD** or **EUR** under **Currency**. Its files are brought in like
any other, and its lines are [coded](coding-bank-lines.md#a-line-of-a-us-dollar-or-euro-account)
in its own currency. Its
[opening balance](opening-balances.md#money-in-us-dollars-or-euros) is entered in
that currency, with what it was worth.

## What the list shows

**In the books** is what your records say the account holds today. **At the
bank** is what the bank last said, if anything has told the books. Money you owe
shows with a minus sign.
