# Operating Magntre Accounting

The [installation bundle](../../deploy/README.md) runs the database, the core,
the ledger and accounting on one server.

The app is at an early stage: it prepares its database, sets up a tenant's books,
imports a chart of accounts, books opening balances, adds users and serves HTTPS
and sign-in for a browser interface. The image is built with
`docker build -f apps/accounting/Dockerfile .` and takes a command as its
argument.

| Command | What it does |
|---|---|
| `migrate` | Brings the schema up to date, then stops. |
| `check` | Checks the database the server would use, and changes nothing. |
| `serve` | Runs `check`, then serves the browser interface until `SIGTERM` or `SIGINT`. |
| `setup --tenant T --country NZ --currency NZD --time-zone Pacific/Auckland` | Creates the tenant's ledger and books, with the account `OPENING` for opening balances. `--name` gives the books the business's name. |
| `books name --tenant T` | Shows the business name, and with `--name` changes it. |
| `accounts import --tenant T` | Reads a chart of accounts from standard input. |
| `opening-balances --tenant T --date D` | Reads opening balances from standard input, and with `--book` sends them to the ledger. |
| `books ledger-check --tenant T` | Reads the books' trial balance from the ledger, to show that these settings can. Changes nothing. |
| `books export --tenant T --out F` | Writes everything the business owns to a new file. See [export everything](export.md#export-everything). |
| `reverse --tenant T --posting KEY` | Shows what would undo a booked posting, and with `--book` sends it to the ledger. |
| `bank add --tenant T --account CODE --label L` | Makes an account of the chart a bank account, with its file mapping read from standard input; `--currency EUR` or `USD` makes it a [foreign currency account](#bank-accounts-and-statement-files). |
| `bank mapping --tenant T --account CODE` | Replaces that mapping. |
| `bank list --tenant T` | Lists the bank accounts. |
| `bank feed --tenant T --account CODE --sub S` | Binds a bank feed to the account; `--unbind` instead of `--sub` removes it. |
| `bank import --tenant T --account CODE` | Reads a bank's CSV file from standard input and shows its lines; with `--save` stores the new ones. |
| `bank lines --tenant T --account CODE` | Lists the stored lines, then what the feed last sent. |
| `bank remove-upload --tenant T --upload ID` | Marks the lines one `--save` of a file stored as removed. |
| `bank exclude --tenant T --line ID --reason R` | Marks a line as not counting; `bank include` undoes it. |
| `bank same --tenant T --line ID --as ID` | Says that a held line is one already stored, the `--as` line. |
| `bank different --tenant T --line ID` | Says that a held line is its own, so that it counts. |
| `bank code --tenant T --line ID` | Shows how a line would be booked from the parts on standard input, and with `--book` books it. |
| `bank undo --tenant T --line ID` | Shows what would undo a coded line, and with `--book` books the reversal. |
| `open-items import --tenant T` | Reads unpaid invoices and bills from standard input and shows their totals; with `--book` stores them. |
| `open-items list --tenant T` | Lists them. |
| `open-items remove --tenant T --document ID` | Marks one as removed. |
| `open-items supply-info --tenant T --document ID --held-on D` | Records from which day the tax invoice of a bill is held. |
| `outbox list --tenant T` | Lists what was saved for the ledger, with its state. |
| `outbox deliver --tenant T` | Sends what is still pending. |
| `outbox run --tenant-file F` | Keeps sending what is pending, for the tenant whose id the file holds, until `SIGTERM` or `SIGINT`. |
| `outbox check --tenant T` | Exits with 1 when a posting has been pending for over 10 minutes. Changes nothing. |
| `outbox verify --tenant T` | Compares what was booked with the ledger, and changes nothing. |
| `users add --tenant T --provider P --name N` | Adds a user and prints a one-time code. |
| `users code --tenant T --user U` | Prints a new code for a user who is neither linked nor disabled. |
| `users list --tenant T` | Lists the users, and who linked. |
| `users unlink --tenant T --user U` | Removes the link to the sign-in account, signs the user out and ends their [assistant connections](browser-interface.md#ai-assistants). |
| `users disable --tenant T --user U` | Shuts the user out for good, assistant connections included. |
| `users reseal --tenant T` | Seals the authenticator secrets under the first key of the key file, to [change the key](../../deploy/README.md#the-web-server). |
| `assistants list --tenant T` | Lists the [assistant connections](browser-interface.md#ai-assistants). |
| `assistants withdraw --tenant T --connection ID` | Ends one of them. |

Every command but `migrate` runs the checks of `check` first. `setup`, `accounts
import`, `opening-balances`, `reverse`, `outbox deliver`, `tax post-rounding` and the `users` commands
that change something accept `--by NAME`, as do `books export`, `books name`, the `bank` commands that change something, `open-items supply-info`, `tax set`, `tax mark-external`, `accounts role`, `gateways set` and `assistants withdraw`.
Only the `users` commands, `assistants withdraw`, `setup` with `--name`, `books name`, `tax set`, `accounts role`, `gateways set`, `tax mark-external`, `tax post-rounding`, `open-items supply-info`, `books export`, `bank code`, `bank undo`,
`bank import`, `bank remove-upload`, `bank exclude`, `bank include`, `bank same` and `bank different`
record it so far. New Zealand and NZD are the only country and
home currency so far. Running `setup` again with the same values does nothing;
with others it is refused. The time zone is an IANA name, such as
`Pacific/Auckland`. A `setup` that failed, for example because the core or the
ledger could not be reached, can be run again: the ledger gives the same ledger
for the same tenant.

The business name is 1 to 100 characters, stays in accounting's own database and
is sent to the signed-in browser as `businessName` with the session, `null` until
one is given. A change records who made it and when, not the name before.

Exit codes: `0` done, `1` failed or something is not booked, `2` input or settings refused, `3` the check
refused the database.

## The browser interface

Moved to [The browser interface](browser-interface.md).

## Sign-in

Moved to [Sign-in and users](sign-in-and-users.md#sign-in).

## Accounts, opening balances and bank lines in the browser interface

Moved to [Routes for accounts, opening balances and bank lines](routes-accounts-and-bank.md#accounts-opening-balances-and-bank-lines-in-the-browser-interface).

## Journals

Moved to [Journals](journals.md).

## GST returns

Moved to [GST returns](gst-returns.md).

## Sales and purchases in the browser interface

Moved to [Routes for sales, purchases and reports](routes-sales-purchases-and-reports.md#sales-and-purchases-in-the-browser-interface).

## Contacts in the browser interface

Moved to [Routes for sales, purchases and reports](routes-sales-purchases-and-reports.md#contacts-in-the-browser-interface).

## Reports in the browser interface

Moved to [Routes for sales, purchases and reports](routes-sales-purchases-and-reports.md#reports-in-the-browser-interface).

## Users

Moved to [Sign-in and users](sign-in-and-users.md#users).

## Export everything

Moved to [Export everything](export.md).

## Chart of accounts

Moved to [Chart of accounts and opening balances](chart-and-opening-balances.md#chart-of-accounts).

## Opening balances

Moved to [Chart of accounts and opening balances](chart-and-opening-balances.md#opening-balances).

## Reversing an entry

Moved to [Chart of accounts and opening balances](chart-and-opening-balances.md#reversing-an-entry).

## Bank accounts and statement files

```sh
docker run --rm -i <settings> accounting bank add --tenant <tenant> --account 100 --label Cheque < mapping.json
docker run --rm -i <settings> accounting bank import --tenant <tenant> --account 100 < statement.csv
```

A bank account is one asset account of the chart, or a liability account for a
card, in the books' home currency unless `--currency` says `EUR` or `USD`. No
account number is kept.

A foreign currency account needs an account of the chart that has no postings.
Its statements are read in its currency, and its lines are coded as
[foreign money](#lines-in-a-foreign-currency). Entering its opening balance is
not built yet, and is refused. Once it holds lines, do not go back to a version
from before foreign currency accounts: that version would code them as home
money. Once one of those lines is coded, do not go back to a version from before
their coding either: its undo would leave the carried value behind.

All bank accounts of the books start on the same first date, the first day whose
lines count. Enter the opening balances first: that date is then the day after
theirs, since the balances hold everything before. Books with no opening entry
need `--first-date D` for their first bank account, and an opening entry booked
later must be dated the day before D. The first date cannot be changed.
`--kind call` or `--kind term` may mark a deposit account; it is only listed so
far.

The mapping says how to read the bank's CSV file:

```json
{
  "skip": 0,
  "date": { "column": "Date", "format": "DD/MM/YYYY" },
  "amount": "Amount",
  "description": ["Payee", "Particulars", "Code", "Reference"]
}
```

`skip` is the number of rows above the heading row, at most 100. Columns are found
by their names in that row, and others are ignored. The date format is `DD/MM/YYYY`, where the
day and the month may be one digit, or `YYYY-MM-DD`. The amount is one column: money in is positive, with or without `+`,
and money out has a `-`; commas between thousands are allowed, and at most two
decimals. The description is made of the 1 to 10 columns listed, in that order, at
most 500 characters.

The file is UTF-8, of at most 5,000 rows and `ACCOUNTING_BANK_FILE_BYTES` (1048576
unless set). Every row below the heading must be a line, so remove a footer first.
Rows of zero and rows before the first date are counted and left out. A mistake
names its row, and the column where one is at fault, never the value, and no line
is shown.

`bank import` marks each row and stores nothing until `--save`, which stores the
`new` ones. Lines have no id from the bank, so rows are matched by date, amount and
description, ignoring case:

- `known`: a stored line matches. If a file holds three such rows and two such
  lines are stored, two are known and one is new.
- `possible duplicate`: only the date and amount match a stored line, or the row has
  the amount of a line a feed sent and is dated at most 3 days from it. That feed
  line may be held. One that is gone at the bank and not coded is matched by the
  same date only.
- `stored from this file`: this file added this row before. It is not added again
  unless that upload is removed.

To store a known or possible row too, name it: `--save --add 4,7`. A named row
already stored from this file is not added again, so the same command can be run
twice. The file itself is not kept, only its SHA-256.

A wrong upload is taken back whole with `bank remove-upload`; the upload's id
is shown by `--save` and by `bank lines`. Its lines stay in the database, marked, and no
longer count. `bank exclude` does that for one line that is not real money or is a
duplicate, with a reason; an excluded line still makes an equal row `known`.

## Open invoices and bills

Moved to [Open invoices and bills](open-items.md).

## Coding a bank line

```sh
docker run --rm -i <settings> accounting bank code --tenant <tenant> --line <id> --book < parts.json
```

A line is booked as one entry, dated as the line, from 1 to 50 parts that add up
to it. Money in is positive:

```json
[
  { "account": "610", "amount": "345.00", "tax": "outside" },
  { "account": "404", "amount": "-10.00", "tax": "standard_purchase", "supplyInfo": "held" }
]
```

`account` is a code of the chart, and never a bank account: a transfer between
own accounts is coded on each side to a transit account. Where the books are
registered for GST on the line's date, each part names a tax code from `tax
show`, and none is chosen for you. `zero_sale` also takes a `reason`. A purchase
with tax says whether the supply information is held: `"supplyInfo": "held"` or
`"not_held"`; where its tax rounds to nothing it may, and nothing is recorded.
The tax is taken out of the amount and goes to the account with the role `tax`.
That account itself is coded only with `outside`, for a payment to or from
Inland Revenue, and so is an account with the role `gateway_clearing`, for a
payout or a customer's payment. No part names an account with the role
`receivable`, `payable`, `sales`, `tax_pending`, `tax_rounding`, `fx_clearing` or
`fx_result`, which only documents and the plugin's own postings move, or
`opening_balances`. A business whose billing system books to the `sales` account
needs a second income account for its other sales.

A part that pays an open invoice or bill names it instead of an account, by the id
that `open-items list` shows, and takes only `document` and `amount`:

```json
[{ "document": "<id>", "amount": "-400.00" }]
```

The amount is signed as the line is: money in pays an invoice, money out a bill,
at most what is outstanding, one part for each document, and in the document's own
currency. Paying moves `receivable` or `payable` and, where the
document has tax, the share of it that now falls due from `tax_pending` to `tax`.
A bill whose supply information is not held is
warned about. The payment still moves the tax to the tax account, so hold the
information before claiming it. `bank undo` takes the payment
back. A paid document is not removed.

A payout of a payment gateway, or a customer's payment of an invoice, is coded to
a clearing account with `outside`, and not to sales: the sale and its GST are
booked where the invoice is.

Without `--book` the entry and its tax are shown and nothing is written. A booked
line is never changed: `bank undo` books the reversal, and the line can be coded
again once the ledger has taken it. A posting that the ledger refuses frees the
line. A held line is not coded, and a coded line is neither excluded nor removed.
A new tax setting starts after the last date with live tax or in a recorded
period.
If the ledger does not answer, the posting stays `pending` and `outbox deliver`
sends it.

### Lines in a foreign currency

The parts of a line in EUR or USD are in that currency and add up to the line.
The bank account keeps the currency, the other accounts are booked in the home
currency, and the account with the role `fx_clearing` holds both sides. Set that
role and `fx_result` first. The parts are converted at the
[rate](#exchange-rates) of the line's date as a running total, so together they
are worth exactly what the line is, and a part may differ by a cent from its own
conversion. The tax is worked out on the home amounts.

Money in is carried at that value. Money out gives up the average value of what
the account holds up to the line's date, and the difference from the value of the
parts goes to `fx_result`. A payment that empties the account takes all the value
it still carries. If a line found late would, at the average up to its date, take
all the value while money stays, it takes the average of what is held now. Code
money in before what was paid from it: money out
beyond what the account holds on the line's date or any day after is refused, as
an overdraft is not built. Money out
is also refused while money in, or the undo of a payment, dated up to the line's
date still waits for the ledger, as the average is not yet known: `outbox deliver`
sends it. Money the
ledger refused, or holds differently (`conflicted` in `outbox list`), is not
counted as held. `bank undo` of money in is refused when it would
leave the account short on any day since, as it has been paid out: undo the
payment first. Paying an invoice or bill, and coding to a gateway
clearing account, are not built for these lines and are refused.

## Exchange rates

EUR and USD rates come from a file you make or are typed. Nothing is fetched.

```sh
docker run --rm -i <settings> accounting rates import --tenant <tenant> < rates.csv
docker run --rm <settings> accounting rates add --tenant <tenant> --currency USD --date 2026-03-31 \
  --quote home_per_foreign --rate 1.6 --source 'typed from the statement'
docker run --rm <settings> accounting rates list --tenant <tenant>
docker run --rm <settings> accounting rates list --tenant <tenant> --currency USD --date 2026-04-02
```

The file is UTF-8 CSV with the heading row `date,currency,quote,rate,source`, of at
most 2,000 rows and 262144 bytes. A date is `YYYY-MM-DD` and not after today in the
books' time zone. The currency is `EUR` or `USD`. The quote says which way round the
rate is printed: `home_per_foreign` is the home currency one foreign unit is worth,
`foreign_per_home` the foreign units one unit of the home currency is worth. The
number printed is kept, not its inverse, with at most 10 digits on each side of the
point and a digit on both sides of a point. The source is 1 to 200 characters saying
where it came from.

A file with a mistake is refused whole, naming the rows at fault, the first 20
mistakes. A currency and date comes once in a file. A rate already held as given is
left alone; a different one for the same currency and date is added beside it and is
the one used from then on. What was booked does not change.

A rate outside the range of its currency is refused, which catches a quote given
the wrong way round: 1 to 3 for USD and 1.2 to 3 for EUR, in New Zealand dollars.
A rate more than 10% from the one of the date before is refused until the same
command is run with `--confirm`, which accepts every such rate in it. A date with
no rate takes the latest of the 4 days before it; `rates list --date` shows which.
`rates list` prints one rate a line: date, currency, quote, rate and then the source,
which is the rest of the line.

The browser interface's server takes the same file at `POST /api/rates/import`, sent
as `text/csv`, with `dryRun=true` to check it and `confirm=true` for a change over
the limit. It answers the counts `added`, `corrected` and `unchanged`, so the same
file sent again answers everything as unchanged. A refused file names each row and a
code in `error.details`: `rate_change` is the one `confirm=true` accepts, and every
other needs the file, the settings or the books put right.

`GET /api/rates?currency=USD` lists the rates of a currency, newest first, 100 dates
that have a rate at a time. `next`, when it is not null, is the `before` to ask for
the older ones with. A currency or `before` it cannot read answers 400. No screen
uses these yet. `serve` reads the [rate settings](database-and-settings.md#settings) and does not start on one it
cannot read.

## Earlier years

Moved to [Earlier years and balance date](earlier-years.md#earlier-years).

## Balance date

Moved to [Earlier years and balance date](earlier-years.md#balance-date).

## Tax registration and account roles

Moved to [Tax registration, account roles and payroll accounts](tax-and-account-roles.md#tax-registration-and-account-roles).

## Payroll accounts

Moved to [Tax registration, account roles and payroll accounts](tax-and-account-roles.md#payroll-accounts).

## A bank feed

Moved to [A bank feed and a billing system](bank-feed-and-billing.md#a-bank-feed).

## A billing system

Moved to [A bank feed and a billing system](bank-feed-and-billing.md#a-billing-system).

## Delivery to the ledger

Moved to [Core, ledger and delivery](ledger.md#delivery-to-the-ledger).

## Core and ledger

Moved to [Core, ledger and delivery](ledger.md#core-and-ledger).

## Database

Moved to [Database, settings and backups](database-and-settings.md#database).

## Settings

Moved to [Database, settings and backups](database-and-settings.md#settings).

## Migrations and backups

Moved to [Database, settings and backups](database-and-settings.md#migrations-and-backups).

## Pages

- [The browser interface](browser-interface.md)
- [Sign-in and users](sign-in-and-users.md)
- [Routes for accounts, opening balances and bank lines](routes-accounts-and-bank.md)
- [Routes for sales, purchases and reports](routes-sales-purchases-and-reports.md)
- [Journals](journals.md)
- [GST returns](gst-returns.md)
- [Export everything](export.md)
- [Chart of accounts and opening balances](chart-and-opening-balances.md)
- [Open invoices and bills](open-items.md)
- [Earlier years and balance date](earlier-years.md)
- [Tax registration, account roles and payroll accounts](tax-and-account-roles.md)
- [A bank feed and a billing system](bank-feed-and-billing.md)
- [Core, ledger and delivery](ledger.md)
- [Database, settings and backups](database-and-settings.md)
- [Registering at a sign-in provider](sign-in-providers.md)
