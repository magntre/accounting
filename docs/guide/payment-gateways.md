# Payment gateways

A **payment gateway** takes money from your customers for you and pays it into
your bank later, as a **payout**. Its **gateway account** in your chart holds the
money in between. A payment your billing system reports is booked there, and the
bank line of the payout is
[coded to the same account](coding-bank-lines.md), so the sale is not counted
twice.

## Choose the account for a gateway

[Add the account to your chart](chart-of-accounts.md) first, as an `asset`.

1. Open **Settings**, then **Payment gateways**.
2. Under **Add a gateway, or move one**, give the **Code the billing system
   sends**, the **Currency** and the **Account**. The code is 1 to 32 of the
   small letters a to z, digits and -.
3. Press **Save**. Where the page asks a question, read it, then press **Yes,
   save it** or **No**.

Each currency of a gateway is set on its own. Several codes may share one
account. A bank account, or an account with another job, such as GST or payroll,
cannot be chosen.
If your billing system reports bank transfers too, give their code an account
here as well.

An account that becomes a gateway account stays one: **that cannot be turned
back**. The page says so before it saves.

## Move a code to another account

Save the same code and currency with the other account. Payments booked already
stay where they are, and later ones go to the new account. So a payout of money
taken before the move is still coded to the **old** account.

The list shows what each account holds now, money still on its way to the ledger
included.
