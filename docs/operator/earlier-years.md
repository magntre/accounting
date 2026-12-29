# Earlier years and balance date

The commands use `books` and `$MAGNTRE_HOME` as set up under
[Books](../../deploy/README.md#books) for the installation bundle. `<tenant>` is
the id in `$MAGNTRE_HOME/tenant`. Tried on commit `c628faf2`, 2026-12-28: a
trial balance imported, listed and withdrawn, and the balance date changed; no
general ledger file.

## Earlier years

```sh
books history import --tenant <tenant> --kind tb --year-end 2025-03-31 --mapping "$(cat mapping.json)" < balances.csv
books history import --tenant <tenant> --kind tb --year-end 2025-03-31 --mapping "$(cat mapping.json)" --commit < balances.csv
books history list --tenant <tenant>
books history withdraw --tenant <tenant> --import <id> --reason 'wrong file'
```

Years from before the books are kept beside them: nothing is sent to the ledger.
`--kind` is `tb`, the trial balance at a balance date, or `gl`, the general
ledger of one year. `--year-end` is a balance date of the books, on or before
the opening date, or before the first entry of books that have no opening
balances. Give the balance date of the old years with
[the balance date command](#balance-date) first if it differed.

Without `--commit` nothing is stored. The command prints the business's name,
the year, the rows read, kept and skipped, the columns it does not read, the
totals, and every account that has no account of the chart. An import is stored
only when every account has one.

The file is UTF-8 CSV in the home currency. The mapping names its columns by
their headings, which differ from one system to another:

```json
{
  "skip": 3,
  "account": "Account",
  "debit": "Debit",
  "credit": "Credit",
  "total": { "column": "Account", "text": "Total" },
  "ignore": [{ "column": "Account", "text": "Section" }],
  "accounts": { "Sales": "400", "Old sales": "400" }
}
```

`skip` is the number of rows above the heading row, empty ones included.
Give `debit` and `credit`, or `amount` for one signed column, debits positive.
A `gl` mapping also has `"date": { "column": "Date", "format": "DD/MM/YYYY" }` (a
date such as `29 Dec 2026` is read too)
(or `YYYY-MM-DD`), and may have `"description"`, a list of columns, and
`"reference"`. A row whose column starts with an `ignore` text, and a row with
no amount, is left out. With `total`, exactly one row must have that text, and
its figures must equal the sum of the rows kept. Every row has as many fields
as the heading row. Accounts in the file are matched by their exact text, apart
from spaces at the ends. A column name, a marker's text and an account code in
the mapping are 1 to 100 characters.
A file has at most 200,000 rows, a description 500 characters and a reference
100. `skip` is at most 100, `description` 10 columns, `ignore` 20 entries and
the mapping 128 KiB.

A file whose debits and credits differ is not stored: the run without
`--commit` prints the difference. A balanced file proves nothing more: nothing
yet checks an earlier year against the books. Opening balances dated before an
imported year ends are refused until that import is withdrawn. Without opening
balances, nothing yet stops a later entry dated inside an imported year.

A year has one live import of each kind. To load it again, withdraw the first;
a withdrawn import and its file stay. The file is kept in the database byte for
byte, so backups grow by its size, up to 20 MiB a file.

## Balance date

`books` is written twice here: first the function, then the first word of the
command's name.

```sh
books books balance-date --tenant <tenant>
books books balance-date --tenant <tenant> --from 2026-04-01 --month 6
```

`setup` stores the month of the balance date, from `--balance-month` or else the
usual month of the country (March for New Zealand), and prints which it took.
Books set up before this release have the months their tax settings held, and
none if they had no tax settings: give them one with `--from` and `--month`.

With neither `--from` nor `--month` the command lists them. A change applies from the
date in `--from`, which is after the latest one, and nothing is changed or
removed. The financial year in which it changes runs from the day after the
previous balance date to the next one, so it is shorter or longer than a year.
If a tax setting no longer fits, the change is stored and the command names the
setting: tax is refused from that date until `tax set` gives one that fits. A
change that would leave booked tax under such a setting is refused.

An owner can also choose the balance date in the browser, under **Settings**,
**Your business**. While nothing is booked it holds for all dates and can be
chosen again. After that it applies from the day after a year end the owner
picks, and needs the approval of Inland Revenue. The page refuses what the
command would only warn about: a date the GST periods do not fit. For such a
date it offers to change how often GST is filed in the same step, once Inland
Revenue has confirmed it: the old periods run to the new balance date, the last
one cut short there if need be, and the new ones start the next day. It also
refuses a year marked final, typed year-end lines, imported history and closed
days on or after the start.

There the owner can also take back the last change, while nothing depends on it
in those same ways: the years are then as if it had not been made. A change
saved together with the GST periods is taken back with them, while no tax is
booked or filed from the new balance date on. Where a first
choice went on without Inland Revenue's approval, the page records it later.
