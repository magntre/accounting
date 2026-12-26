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
  this account. It is needed once there is such a profit.
- `unrealised` is the account their unrealised exchange difference is on.
  Without it ours is a line of its own.

A file whose debits and credits differ is refused, and so are books without a
balance date, and books with income or expense held in a foreign currency.

| Exit code | Meaning |
|---|---|
| 0 | the two agree |
| 4 | something differs, however little |
| 2 | refused: the file, the mapping, the date, or books that changed while they were read |
| 1 | the command could not run |
