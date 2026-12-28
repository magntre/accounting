# Bank files

A **bank line** is one transaction on a bank statement. Bring lines in from the
CSV file your bank gives you, then [code them](coding-bank-lines.md).

[Add the bank account](bank-accounts.md) first.

## Bring in a file

1. Download the transactions from your bank as a CSV file.
2. Open **Bank**, then **Bank files**.
3. Choose the **Bank account**.
4. Choose your file under **Bank file (CSV)**.
5. Press **Check file**. Nothing is brought in yet.
6. Read the list, then press the **Take in** button, which says how many lines.

A file can have up to 5,000 rows.

## Lines you already have

Each line in the check is marked:

| Mark | Meaning |
|---|---|
| New | Not in the books yet |
| In already | A line has the same date, amount and details |
| Possibly in already | A line has this amount on or near this date |
| Taken in from this file before | This file brought it in |

Only new lines are taken in. If a line marked **In already** or **Possibly in
already** is really another payment, tick **Take in anyway** beside it.

Lines of zero, and lines dated before the account's first day, are left out. The
page says how many.

## Remove a file

Under **Taken in before**, press **Remove** beside the file, and then **Remove**
again. If some of its lines are coded, there is no **Remove** button until you
[take them back](undoing-coding.md).
