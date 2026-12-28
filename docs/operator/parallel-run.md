# Comparing a trial balance

What the person sees is in
[comparing with your old system](../guide/comparing-with-your-old-system.md).
The commands use `books` as set up under
[Books](../../deploy/README.md#books) for the installation bundle. Tried on
commit `c628faf2`, 2026-12-28: both comparisons on invented figures.

```sh
books compare trial-balance --tenant <tenant> --date 2027-05-31 --mapping "$(cat compare.json)" < trial-balance.csv
```

The file is UTF-8 CSV in the home currency. The mapping names its columns by
their headings:

```json
{
  "skip": 3,
  "code": "Code",
  "name": "Account",
  "debit": "Debit",
  "credit": "Credit",
  "total": { "column": "Account", "text": "Total" },
  "accounts": { "OLD-1": "404" },
  "together": [["820", "821"]],
  "retained": "960",
  "unrealised": "498"
}
```

`code` is the column that holds the account code. `skip`, `debit` and `credit`
or `amount`, `total` and `ignore` are as for
[earlier years](earlier-years.md). `name` is shown for a row that matches
nothing. Keep the file: it holds your list for the next month.

- `accounts` gives our code for each code of theirs that differs.
- `together` compares several of our accounts as one line, where the old system
  has one. Point their code at any of them.
- `retained` is our account of retained earnings. Income and expense are
  compared for the financial year, and the profit of earlier years is added to
  this account. It is needed once there is such a profit. When the chart has no
  such account, name an equity account here and map theirs to it in `accounts`.
- `unrealised` is the account their unrealised exchange difference is on.
  Without it ours is a line of its own.
- `left` lists their codes left without an account of ours. The page writes it, so
  that it asks only about new ones. The command takes it and does nothing with it.
- `entries` names the columns of their file of entries, for the pairing of the
  month's entries: `account`, `amount` or `debit` and `credit`, `date` with its
  `format`, and if wanted `description`, `reference`, `skip`, `total` and `ignore`.
  Their accounts are matched with `accounts`. The command does not use it.

The answer lists causes first, then what is left over account by account.

A cause is something whose whole entry the books know: a draft bill, an unpaid
invoice or bill the other system does not have, an entry not in the ledger yet
or booked after the date. It is taken off every account it touches at once, and
only when that brings each of them closer to agreeing, without going further
than 0.05 past it. An invoice or bill is taken as missing from the other system
only when what customers or suppliers owe then agrees. Of two that fit equally,
both are named. When what is owed differs for more
than one reason, an invoice or bill is named as one that may not be in the other
system (`perhaps`): an income or expense account is out by exactly its amount,
what is owed still differs, and no other fits. A bank line not coded explains the bank account, and when one
other account is left out by the same amount the other way it is named as the
likely place.

Under an account left over is what is not explained. On what customers or
suppliers owe, where no cause touched it, each invoice or bill open here for
exactly the difference is named. Two accounts with no cause, left out by the
same amount in opposite ways, are named together at the end. When nearly every
income and expense account stays out after the causes with their figure smaller
on the same side, it says that the file may hold one month instead of the year
to date.

A file whose debits and credits differ is refused, and so are books without a
balance date, and books with income or expense held in a foreign currency.

| Exit code | Meaning |
|---|---|
| 0 | the two agree |
| 4 | something differs, however little |
| 2 | refused: the file, the mapping, the date, or books that changed while they were read |
| 1 | the command could not run |

## A GST return

```sh
books compare gst-return --tenant <tenant> --period-end 2027-05-31 --boxes "5=11500.00,11=575.00,15=1425.00"
```

Boxes that differ by 0.05 or less are listed apart, and our entries are listed
only when a box differs by more. The exit code is 0 when the boxes given agree, 4 when one differs, 2 when the
command refuses, and 1 when it could not run. The entries are printed without
descriptions or names. The command reads the books and not the ledger.
