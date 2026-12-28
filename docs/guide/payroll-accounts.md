# Payroll accounts

A payroll system can send each pay run to the books as totals: wages, PAYE,
KiwiSaver and so on. You choose the account each total is booked to. This is for
the books; [running payroll](payroll.md) is kept apart.

[Add the accounts to your chart](chart-of-accounts.md) first: the cost of wages
and of employer KiwiSaver takes an `expense` account, what you owe takes a
`liability` account, and other deductions may take a `liability`, `asset` or
`income` account.

1. Open **Settings**, then **Payroll accounts**.
2. Choose the account for each total, and press **Save** beside it.

Several totals may share one account. A bank account, or an account with another
job, such as GST or a payment gateway, is not offered. An account chosen here
cannot be given one of those jobs later, even after payroll moves to another one.

The page says how many totals have no account yet. A pay run that needs one of
them is held: choose the account, then have the payroll system send the run
again. A change does not move a pay run already booked, queued to be booked or
refused by the ledger: it keeps its accounts. A run that is held, or waiting for
an earlier run, takes the accounts chosen when the payroll system next sends it.

## The pay runs sent

Open **Purchases**, then **Pay runs**, to see each run the payroll system has
sent: the date it was paid, what it cost, and whether it is booked. A run's page
shows its totals, the entry it made in the books, and the run it replaces or is
replaced by. The account lines of a report lead there too. Both show totals only:
pay for each person stays in payroll.

A run is named by its pay date, and by its pay period when payroll sent one.
Where two runs of one pay date would still read the same, the one that takes the
place of another is marked as a correction, or each is given with its total.
