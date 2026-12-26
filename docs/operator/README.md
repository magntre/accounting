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
| `users unlink --tenant T --user U` | Removes the link to the sign-in account and signs the user out. |
| `users disable --tenant T --user U` | Shuts the user out for good. |
| `users reseal --tenant T` | Seals the authenticator secrets under the first key of the key file, to [change the key](../../deploy/README.md#the-web-server). |

Every command but `migrate` runs the checks of `check` first. `setup`, `accounts
import`, `opening-balances`, `reverse`, `outbox deliver`, `tax post-rounding` and the `users` commands
that change something accept `--by NAME`, as do `books export`, `books name`, the `bank` commands that change something, `open-items supply-info`, `tax set`, `tax mark-external`, `accounts role` and `gateways set`.
Only the `users` commands, `setup` with `--name`, `books name`, `tax set`, `accounts role`, `gateways set`, `tax mark-external`, `tax post-rounding`, `open-items supply-info`, `books export`, `bank code`, `bank undo`,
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

| Route | Takes and answers |
| --- | --- |
| `GET /api/contacts` | By name, up to 100 a page. `search`: part of a name, up to 200 characters, case ignored; `after`: the `next` of the page before (renaming that contact between two pages moves the position). Answers `contacts`, each with `id`, `name`, `email` and `fromSender` (another system sends it), and `next`: what to pass as `after`, `null` on the last page. |
| `GET /api/contacts/{id}` | Also `country`, `addressLines`, `taxNumber`, `changedAt`, and `sales` and `purchases`: the open invoices and bills whose party has this name, case and spaces ignored, as the lists of sales and purchases give them, newest first. A request looks through the newest 1,000 of both kinds together, paid ones too; `more` says older ones were not looked at. |
| `POST /api/contacts` | JSON `name` (1 to 200 characters, stored with outer spaces cut and runs of spaces made one) and any of `email` (up to 254), `country` (two capital letters, or empty), `addressLines` (up to six, 200 each) and `taxNumber` (up to 30). Answers `id`. 409 `contact_exists` when a contact has the name, with its `id` as `value`; a request repeated after a lost answer gets this too. So does a name already made another way, such as by coding a bank line, with other fields or none: read that contact before taking the request as stored. |
| `POST /api/contacts/{id}` | All five fields and `changedAt`, the string exactly as read. 409 `contact_changed` when somebody changed it meanwhile (a change moves `changedAt`: read the contact again before the next one), `contact_exists` for another contact's name, `from_sender` for one another system sends; 404 for an id that is no contact. |

A refusal's `error.code` is `conflict` (409) or `refused` (400). Its own name
(`contact_exists`, `contact_changed`, `from_sender`, `bad_contact`) is the `code`
in `error.details`, beside `value` and `column`. A change that is repeated with
the values already stored answers `id` again, whatever its `changedAt`, unless
another system sends the contact.

The `GET` routes need `contacts.read` and the `POST` routes `contacts.write`,
which the owner holds; without it the answer is 403. A contact's `sales` are
empty without `sales.read`, its `purchases` without `purchases.read`. A refused
field answers 400 `bad_contact` with its name as `column`; a `search` or `after`
or `changedAt` that does not read answers `bad_request`, and an `after` that is
no contact gives an empty page.

A document keeps only the other party's name, so a renamed contact no longer
shows the documents under its old name; they stay open in the lists of sales and
purchases. Two contacts may share a name when another system sends them, and
each then shows the same documents.

## Reports in the browser interface

Moved to [Routes for sales, purchases and reports](routes-sales-purchases-and-reports.md#reports-in-the-browser-interface).

## Users

Moved to [Sign-in and users](sign-in-and-users.md#users).

## Export everything

Moved to [Export everything](export.md).

## Chart of accounts

```sh
docker run --rm -i <settings> accounting accounts import --tenant <tenant> < chart.csv
```

A CSV file in UTF-8 of at most 500 rows and 256 KiB, with lines ending in LF or
CRLF and the header `code,name,type`. A mistake names its row, counted from the
header as row 1. A code is 1 to 20 ASCII letters, digits, points or hyphens, compared exactly; a name up
to 100 characters without tabs or other control characters; a type `asset`, `liability`, `equity`, `income` or `expense`.
A new code is added, a known one takes the new name, and accounts not in the file
stay. An account keeps its type: a row with another is a mistake. A file with any mistake changes nothing, and the
first 20 mistakes are listed.

In this file, and in every other CSV file read here, a row with nothing in any
column, such as `,,`, is skipped as an empty line is.

### Your own column names

A chart or opening balances exported elsewhere need not be retyped: give
`--mapping` with JSON that names your columns.

```sh
docker run --rm -i <settings> accounting accounts import --tenant <tenant> \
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
mapping, and the browser interface takes only that file.

## Opening balances

```sh
docker run --rm -i <settings> accounting opening-balances --tenant <tenant> --date 2026-04-01 < balances.csv
```

The balances are those at the end of the date, which is a day from 1900-01-01 to
today in the books' time zone. The file has the header `code,debit,credit`, with
the same limits as the chart. A code is one of the chart's, at most once, with an
amount on one side. A row with no amount, or zero, adds nothing, but its code is
checked like any other. An amount is
digits with at most two decimals, such as `1234.50`: no sign, currency symbol or
thousands separator.

An amount has at most 15 digits counted in cents, so the largest is `9999999999999.99`. This holds for opening
balances, statement files, open invoices and bills, and coding.

Without `--book` nothing is written: the command shows the totals and, if debits
and credits differ, the line it would book to `OPENING` to balance them. To book,
run it again with `--book`, and with a difference also `--difference=X`, as the
first run printed it.

Where bank accounts exist, the date must be the day before their first date (see
below), or the command refuses with `bank_first_date`. Where a journal stands,
the date must be before it, or the command refuses with
`journal_before_opening`.

A tenant has one opening entry that stands. Running the command again with the same date and
file sends it if it is still pending, and reports it; another date or other lines
are refused.

## Reversing an entry

```sh
docker run --rm <settings> accounting reverse --tenant <tenant> --posting acc:opening/1 --book
```

A booked entry is never changed. `reverse` books a second one, under the key of the
first with `/void`, on the same date and with debit and credit swapped. Without
`--book` it only says what it would book. It needs a ledger that accepts
`reverses_entry_id`. Once the reversal of an opening entry is booked,
`opening-balances` books a new one, as `acc:opening/2`; while a reversal is
saved and not booked it refuses; `outbox list` shows why. A reversal is not reversed,
and a bank posting is undone with `bank undo`, not with this command.
If the date is in a locked period, the ledger refuses the reversal.

## Bank accounts and statement files

```sh
docker run --rm -i <settings> accounting bank add --tenant <tenant> --account 100 --label Cheque < mapping.json
docker run --rm -i <settings> accounting bank import --tenant <tenant> --account 100 < statement.csv
```

A bank account is one asset account of the chart, or a liability account for a
card, in the books' home currency unless `--currency` says `EUR` or `USD`. No
account number is kept.

A foreign currency account needs an account of the chart that has no postings.
Its statements are read in its currency. Coding its lines and entering its
opening balance are not built yet, and are refused. Once it holds lines, do not
go back to a version from before foreign currency accounts: that version would
code them as home money.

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

```sh
docker run --rm -i <settings> accounting open-items import --tenant <tenant> --book < items.csv
```

The invoices and bills still unpaid at the opening date, entered after the opening
balances. A file exported elsewhere can keep [its own column names](#your-own-column-names-for-open-items).
Without them, the file has one row for each line of a document, under exactly this
header, and rows with the same kind, party and number are one document:

```csv
kind,number,party,date,account,code,gross,tax,supply_info
invoice,INV-7,Example Customer,2026-03-12,200,standard_sale,1150.00,150.00,
bill,B-31,Example Supplier,2026-03-20,400,standard_purchase,230.00,30.00,held
```

`kind` is `invoice` or `bill`. `date` is the document's own date, not after the
opening date. `account` is a code of the chart, not of a bank account and without a
role. A line may be negative, such as a discount, but a document totals more than
zero. Where the books were registered for GST on the document's date, each line
names a tax code from `tax show`. A code with tax takes `tax`, the document's own
figure, which is kept as written. It is refused when it differs from the rate's
figure by more than 1% of that figure and a cent, or by more than 1.00. A code
without tax takes none. Before registration, `code` and `tax` are
empty. A bill line with tax says in `supply_info` whether its tax invoice is held:
`held` or `not_held`. It is empty on every other line. Amounts are in the home currency of the books. A number has up to 50 characters and
a party up to 200. A file has at most 1000 rows and 256 KiB.

The header may end in one more column, `due_date`: the day the document is to be
paid by, written like `date` and not before it, the same on every row of a
document. Where it is empty or the column is left out, the due date is unknown,
and `open-items list` says so.

Nothing is posted to the ledger, because the opening balances already hold these
amounts. The command shows the file's totals beside the opening balances of the
accounts with the roles `receivable`, `payable` and `tax_pending`, with the
difference. A difference is not refused. Without `--book` nothing is written. A
document that is stored already is left alone, and one with the same number and
other content is refused until `open-items remove` marks the stored one as removed.
A due date counts as content only where the file gives one.
The order of a document's lines does not count. `open-items list` prints the ID that
`remove` takes first on each line. A removal is not undone: importing the file again
stores a new document. A stored bill keeps what it said about its tax invoice,
whatever a later file says.

When the tax invoice of a `not_held` bill arrives, record the day from which it is
held, today or earlier:

```sh
docker run --rm <settings> accounting open-items supply-info --tenant <tenant> --document <id> --held-on 2026-05-04
```

The record is made once and is not changed, so check the day. In a return the tax
of such a bill counts on the later of the day it was paid and the day the invoice
was held. Where that day lies in a period already filed, it is a late item.

A payment whose posting the ledger refused or found in conflict does not count as
paid; one still waiting for the ledger does. `open-items list` says after such a document how much is not booked, and
`outbox list` shows why.

### Your own column names for open items

`open-items import --mapping` takes JSON that names your columns, as for the
[chart](#your-own-column-names):

```sh
docker run --rm -i <settings> accounting open-items import --tenant <tenant> \
  --mapping '{"all":"invoice","number":"Invoice","party":"Customer","date":{"column":"Issued","format":"DD/MM/YYYY"},"account":"Account","gross":"Total","tax":"GST","code":"Tax rate","codes":{"GST on income":"standard_sale"}}' < unpaid.csv
```

| Key | Meaning |
|---|---|
| `number`, `party`, `account`, `gross` | The columns, all needed. |
| `date` | `column`, and `format`: `YYYY-MM-DD` (when left out) or `DD/MM/YYYY`. `due_date` is read in the same format. |
| `kind` or `all` | `kind` is the column that tells invoices from bills. For a file of one sort, `all` is `invoice` or `bill`. |
| `due_date`, `tax`, `code`, `supply_info` | Columns, each optional. |
| `kinds`, `accounts`, `codes`, `supplies` | What your file says, mapped to `invoice` or `bill`, to a code of the chart, to a tax code from `tax show`, and to `held` or `not_held`. A value the map does not name is read as written. A map needs the column it maps. |
| `skip`, `ignore` | As for the chart. |

A bill line with tax needs `supply_info`, as in the file below: where your file
has no such column, add one. In your `kind` column `invoice` and `bill` are read in any case. Headings
and maps are matched, and columns not named are listed, as for the chart. A `$` before the digits of `gross` and `tax` is read in NZD books. A
mistake names our column, not yours. A date not in the format given is refused as
a bad date. Everything else is judged as in the file below, and nothing is
guessed: an unknown tax code or account is refused by name.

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
- [Earlier years and balance date](earlier-years.md)
- [Tax registration, account roles and payroll accounts](tax-and-account-roles.md)
- [A bank feed and a billing system](bank-feed-and-billing.md)
- [Core, ledger and delivery](ledger.md)
- [Database, settings and backups](database-and-settings.md)
- [Registering at a sign-in provider](sign-in-providers.md)
