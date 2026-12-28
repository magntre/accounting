# Bank accounts

Add each bank account and credit card of the business, so that its transactions
can be brought in. [Import your chart](chart-of-accounts.md) first: the chart
needs one account for each bank account. Use an `asset` account for money you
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
4. Choose the **Amount column**. Money going out must have a minus sign. A file
   with money in and money out in two separate columns cannot be used.
5. Tick at least one of the **Details columns**, such as payee and reference.
   You can tick up to 10.

Dates need four digits for the year and two for the day and month, such as
`01/04/2026` or `2026-04-01`. A date written `1/4/2026` is refused. A file
without a row of headings cannot be used. To change the columns later,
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
