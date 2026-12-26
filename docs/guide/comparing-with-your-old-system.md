# Comparing with your old system

While your old system runs beside this one, you can check each month that the
two agree. Nothing is booked or stored, and no report changes.

There is no screen for this yet. The person who runs the server does it with a
command.

## What to do each month

1. In the old system, save the trial balance to the last day of the month as a
   CSV file. If it offers a column for the month and a column for the year to
   date, you want the year to date.
2. Note the headings of the columns that hold the account code, and the debit
   and credit, or the one signed amount.
3. Ask for the comparison to the same day, with the
   [command](../operator/parallel-run.md).

## What the answer says

Each account that differs is listed with their figure, ours, and ours less
theirs. Debits are positive. An account on one side only counts as zero on the
other. A row of their file that matches no account here is listed too.

Under an account that differs is what these books can see that they have not
counted the same way, with the amount each would take off the difference:

- bank lines to that day that are not coded yet, on the bank account only;
- entries still waiting to reach the ledger, not ones it refused or holds
  differently;
- entries dated by that day and booked after it, because the period was locked,
  unless undone since;
- draft bills dated by that day, in the home currency, that are complete enough
  to approve;
- invoices held here, in the home currency, dated by that day and after the
  opening date, with no payment, credit or refund sent with them: their total, on
  the account owed to you only. One held because its number is taken, or because
  it matches no opening item, is not counted.

**Explained** means these add up to the difference exactly. Otherwise the answer
says how much is not explained. They are likely causes, not findings: the old
system's entries are not read.

Differences of five cents or less are listed apart with their sum. They often
come from tax rounded on each line in one system and on the whole invoice in the
other.

If income and expense differ on nearly every account, check first that you
picked the year to date.

A foreign account may differ only because the two systems used another rate.

Bookings that have not reached the ledger yet are not counted, and the answer
says how many there are.
