# Comparing a trial balance

What the person sees is in
[comparing with your old system](../guide/comparing-with-your-old-system.md).
The commands use `books` as set up under
[Books](../../deploy/README.md#books) for the installation bundle.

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

Under an account that differs are the bank lines not coded, the bookings and
each draft bill that would account for it, and what is left over. On what
customers or suppliers owe, where nothing else is seen, each invoice or bill
open here for exactly the difference is named. Two accounts left out by the same amount, opposite
ways, are named together at the end.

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

The exit code is 0 when the boxes given agree, 4 when one differs, 2 when the
command refuses, and 1 when it could not run. The entries are printed without
descriptions or names. The command reads the books and not the ledger.
