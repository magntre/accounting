# Chart of accounts and opening balances

A new set of books needs its chart of accounts, then the balances of those
accounts at the end of the day before you start. Both are read from CSV files.

The commands use `books` and `$MAGNTRE_HOME` as set up under
[Books](../../deploy/README.md#books) for the installation bundle. `<tenant>` is
the id in `$MAGNTRE_HOME/tenant`. Tried on commit `4f880071`, 2026-12-26.

## Import the chart

1. Write [the chart file](#the-chart-file), or use one exported elsewhere with
   [its own column names](#your-own-column-names).
2. Import it:

   ```sh
   books accounts import --tenant <tenant> < chart.csv
   ```

A file with any mistake changes nothing, and the first 20 mistakes are listed.

## The chart file

A CSV file in UTF-8 of at most 500 rows and 256 KiB, with lines ending in LF or
CRLF and the header `code,name,type`. A mistake names its row, counted from the
header as row 1. A code is 1 to 20 ASCII letters, digits, points or hyphens, compared exactly; a name up
to 100 characters without tabs or other control characters; a type `asset`, `liability`, `equity`, `income` or `expense`.
A new code is added, a known one takes the new name, and accounts not in the file
stay. A file never changes a type: a row with another is a mistake.
`POST /api/accounts/change` can, while the account is used for nothing.

In this file, and in every other CSV file read here, a row with nothing in any
column, such as `,,`, is skipped as an empty line is.

### Your own column names

A chart or opening balances exported elsewhere need not be retyped: give
`--mapping` with JSON that names your columns.

```sh
books accounts import --tenant <tenant> \
  --mapping '{"code":"Account code","name":"Account","type":"Kind","types":{"Bank":"asset"}}' < chart.csv
```

| Key | Meaning |
|---|---|
| `skip` | Rows above the heading row, 0 to 100. |
| `code`, `name`, `type` | For a chart, the three columns. |
| `types` | For a chart, the type each of your types is; our own five are read in any case. |
| `code`, and `amount` or `debit` and `credit` | For opening balances. In an `amount` column a debit is positive and a credit negative. |
| `accounts` | For opening balances, your account as written mapped to a code of the chart. |
| `ignore` | A list of `{"column","text"}`: rows where the column starts with the text are left out, such as a total row. |

Each heading you name must appear exactly once in the heading row, matched as
written, spaces and case included; other columns
are not read, and the command lists them. Spaces around a value are dropped. Amounts may have thousands
separators, a leading sign and, in NZD books, a `$` before the digits. The keys
of `types` and `accounts` are matched with their case, without the spaces around
them; no key may be blank and no two may then be the same. An account or type the
map does not name is read as written, as a code or as one of our types. The mapping is at most 64 KiB
with at most 20 `ignore` entries, each text up to 100 characters. With a mapping,
a mistake names its row counted from the top of the file, and our column rather
than yours: `code`, `name`, `type`, `debit` or `credit`, where an `amount` that
is not a number counts as `debit`. A row with no amount, or a
zero one, is left out without its code being checked. The command lists the rows
left out by number. The limits are those of the file without a
mapping. The browser interface takes no mapping: for a chart it asks for the
columns and the types on the page, and for opening balances it takes only that
file.

## Book the opening balances

1. Write [the balances file](#the-balances-file). The date is the day the
   balances are at the end of.
2. Try it. Nothing is written yet:

   ```sh
   books opening-balances --tenant <tenant> --date 2026-04-01 < balances.csv
   ```

   The command shows the totals and, if debits and credits differ, the line it
   would book to `OPENING` to balance them.
3. Book it by adding `--book`, and where there is a difference also
   `--difference=<difference>` with the
   figure the first run printed:

   ```sh
   books opening-balances --tenant <tenant> --date 2026-04-01 --book --difference=<difference> < balances.csv
   ```

A tenant has one opening entry that stands. Running the command again with the
same date and file sends it if it is still pending, and reports it; another date
or other lines are refused.

## The balances file

The date is a day from 1900-01-01 to today in the books' time zone. The file has
the header `code,debit,credit`, with the same limits as the chart. Money in EUR
or USD needs two more columns, `currency` and `home_value`
(see [foreign currency accounts](bank-accounts-and-coding.md#foreign-currency-accounts)).
The accounts with the roles `receivable`, `payable` and `gateway_clearing` take
them too, one row for each currency:

```csv
code,debit,credit
620,1150.00,
800,,230.00
```

A code is one of the chart's, at most once, with an amount on one side. A row with
no amount, or zero, adds nothing, but its code is checked like any other. The
account with the role `fx_clearing` takes no amount: it moves only with money in
another currency. An amount is digits with at most two decimals, such as `1234.50`: no sign, currency
symbol or thousands separator. It has at most 15 digits counted in cents, so the
largest is `9999999999999.99`. This holds for opening balances, statement files,
open invoices and bills, and coding.

Where bank accounts exist, the date must be the day before their first date (see
[bank accounts](bank-accounts-and-coding.md#bank-accounts-and-statement-files)), or the command refuses with `bank_first_date`. Where a journal stands,
the date must be before it, or the command refuses with
`journal_before_opening`.

## Add money in EUR or USD later

Books opened in home money only can take their balances in EUR or USD afterwards,
at the same date. Give a file with only those rows, in
[the form above](#the-balances-file):

```csv
code,debit,credit,currency,home_value
190,1000.00,,USD,1600.00
```

```sh
books opening add --tenant <tenant> < added.csv
books opening add --tenant <tenant> --book --difference=<difference> < added.csv
```

The added entry is balanced to the opening balances account, so `--book` needs the `--difference` that the
first run prints. What is booked
already is not reopened, so take out of the file any amount the first entry holds
in home money. A foreign currency account that has a posting, a receivable or
payable account that has an opening balance in that currency, and a gateway
clearing account that has any posting in that currency are refused with `opened`. Running the same file
again with `--book` reports the entry that is there. Amounts owed that are added this way are entered as
open items like the others.

The opening balances screen shows the first entry only. The added entry has a key
of its own, such as `acc:opening-added/1`: to correct it,
[reverse](#reverse-the-entry) that key. Reversing the first entry leaves the added
ones standing, so reverse them too: until then booking the first again is refused
with `opening_added`.

## Reverse the entry

The owner of the books corrects them in the browser, under Settings, Opening
balances, which cancels and books again in one step. From the command line,
reverse the entry and book them again.

1. See what would be booked. Nothing is written yet:

   ```sh
   books reverse --tenant <tenant> --posting acc:opening/1
   ```

2. Book the reversal:

   ```sh
   books reverse --tenant <tenant> --posting acc:opening/1 --book
   ```

A booked entry is never changed. `reverse` books a second one, under the key of the
first with `/void`, on the same date and with debit and credit swapped. It needs a ledger that accepts
`reverses_entry_id`. Once the reversal of an opening entry is booked,
`opening-balances` books a new one, as `acc:opening/2`; while a reversal is
saved and not booked it refuses; `outbox list` shows why. A reversal is not reversed,
and a bank posting is undone with `bank undo`, not with this command.
If the date is in a locked period, the ledger refuses the reversal.
