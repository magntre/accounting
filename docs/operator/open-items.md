# Open invoices and bills

These are the invoices and bills still unpaid at the opening date. Enter them
once, after the opening balances. Nothing is posted to the ledger, because the
opening balances already hold these amounts.

The commands use `books` and `$MAGNTRE_HOME` as set up under
[Books](../../deploy/README.md#books) for the installation bundle. `<tenant>` is
the id in `$MAGNTRE_HOME/tenant`. Tried on commit `4f880071`, 2026-12-26.

## Import them

A signed-in owner can do this on **Settings**, **Unpaid invoices and bills**,
with an old system's list read by its column headings, or a file under
[our column names](#the-file): check it, then save. The steps below do the same
from the command line, which also takes your own column names.

1. Write [the file](#the-file), or use one exported elsewhere with
   [its own column names](#your-own-column-names-for-open-items).
2. Try it. Nothing is written yet:

   ```sh
   books open-items import --tenant <tenant> < items.csv
   ```

   The command shows how many documents and contacts are new, and the totals
   of what is stored already and what is new beside the opening balances of the accounts with the roles `receivable`,
   `payable` and `tax_pending`, with the difference. A difference is not refused;
   for `tax_pending` see [GST on unpaid items](#gst-on-unpaid-items).
3. Store them:

   ```sh
   books open-items import --tenant <tenant> --book < items.csv
   ```

A document that is stored already is left alone. One with the same number and
other content is refused until the stored one is [removed](#remove-one). A due
date counts as content only where the file gives one, and the order of a
document's lines does not count.

## GST on unpaid items

On the payments basis the GST of an unpaid invoice or bill waits on the account
with the role `tax_pending`, and paying it moves the GST to the account with the
role `tax`. `tax set` makes that account, coded `GSTUNPAID`, where no account has
the role yet. An old system often holds all GST on one account, so the opening
balances may not hold the items' GST on `tax_pending`.

Once every unpaid invoice and bill is stored, see what would move, then book it
with the `--difference` the first run prints and one of the two `--from` codes it
names: the GST account where its opening balance already holds this GST, or
Opening balances where it does not. The difference is the GST of the items less
what the opening balances hold on `tax_pending`, so it is negative where the move
goes out of `tax_pending`:

```sh
books open-items gst --tenant <tenant>
books open-items gst --tenant <tenant> --book --difference=<difference> --from=<code>
```

One entry, dated the opening date, moves the difference between the unpaid
account and the account named. It is an added opening entry, such as
`acc:opening-added/1`. If it could not be sent to the ledger, `outbox deliver`
sends it; this command then has nothing left to move. Running the command again
after more items are stored or removed offers the move that is then needed. It
offers nothing while no item with GST was ever stored.

A move booked before every item was in needs nothing taken back: store the rest
and run the command again for the further move. To undo a move altogether,
[reverse](chart-and-opening-balances.md#reverse-the-entry) its key, or press
**Take the move back** on the Opening balances page.

With the books closed through the opening date or later the move is refused as
`closed_books`. An owner reopens them to before that date in Settings, Close the
books, books the move, and closes them again. A move dated in a period the
ledger has locked is refused as `period_locked`, and nothing is stored. If the
lock cannot be read, the move is sent and the ledger judges its date: a refusal
is then listed under Refused bookings.

Until then, paying, refunding or crediting in accounting an item with GST that
was dated on or before the opening date is refused as `opening_gst`. A payment
that a billing system sends is not refused: it is booked, and the move still
puts both accounts right.

## The file

One row for each line of a document, under exactly this header. Rows with the same
kind, party and number are one document.

```csv
kind,number,party,date,account,code,gross,tax,supply_info
invoice,INV-7,Example Customer,2026-03-12,200,standard_sale,1150.00,150.00,
bill,B-31,Example Supplier,2026-03-20,400,standard_purchase,230.00,30.00,held
```

| Column | What it holds |
|---|---|
| `kind` | `invoice` or `bill`. |
| `number` | Up to 50 characters. |
| `party` | The customer or supplier, up to 200 characters. |
| `date` | The document's own date, not after the opening date. |
| `account` | A code of the chart, not of a bank account and without a role other than `sales`. |
| `code` | A tax code from `tax show`. Empty before GST registration. |
| `gross` | The line's amount with its tax. For a document paid in part before the opening date, what was still unpaid of it. |
| `tax` | The document's own tax figure. For one paid in part before the opening date, the tax in what was still unpaid. |
| `supply_info` | On a bill line with tax, `held` or `not_held`: whether its tax invoice is held. Empty on every other line. On the invoice basis only `held` is taken. |

- A line may be negative, such as a discount, but a document totals more than zero.
  A document whose rows are in one currency and total less than zero is a credit,
  which cannot be carried in yet: it is refused as `credit`, whose `value` holds
  `invoice` or `bill`, the amount (a plain decimal such as `1234.50`, followed by
  the currency when it is not the books' own) and the party, separated by tabs.
  Any other document that does not total more than zero is refused as `total`.
- Where the books were registered for GST on the document's date, each line names a
  tax code. A code with tax takes `tax`, which is kept as written. It is refused
  when it differs from the rate's figure by more than 1% of that figure and a cent,
  or by more than 1.00. One above the rate's figure by more than that is refused
  as `tax_above`: give the tax in what was still unpaid. A code without tax takes
  none. Before registration, `code` and `tax` are empty. A code that does not fit is
  refused as `tax_code`, whose `value` holds the codes that do, separated by spaces.
- Amounts are in the home currency of the books, unless the row says
  [another currency](#documents-in-another-currency).
- A file has at most 1000 rows and 256 KiB.

The header may end in up to three more columns, in this order:
`due_date`, `currency` and `home_value`; the last ones may be left out.
`due_date` is the day the document is to be paid by, written like `date` and not
before it, the same on every row of a document. Where it is empty or the column
is left out, the due date is unknown, and `open-items list` says so.

### Documents in another currency

```csv
kind,number,party,date,account,code,gross,tax,supply_info,due_date,currency,home_value
invoice,INV-8,Example Customer,2026-03-12,200,zero_sale,1000.00,,,,USD,1650.00
```

`currency` is `USD` or `EUR`, the same on every row of a document. `gross` and
`tax` are then in that currency, and `home_value` is what the old books carried
the line's `gross` at, at the document's original rate, with the same sign. Its
tax in the home currency is taken in proportion. A revaluation booked at a
balance date is not part of it. No exchange rate is stored.

First give the opening balances of the `receivable` and `payable` accounts their
amounts in each currency, as
[for a foreign account](chart-and-opening-balances.md#book-the-opening-balances).
The command then shows, for each currency, the totals and values beside the
opening balances. A document in another currency is
[paid from a bank line](bank-accounts-and-coding.md#paying-a-document-in-eur-or-usd)
like any other. A file with
[your own column names](#your-own-column-names-for-open-items) holds home
currency documents only.

## List them

```sh
books open-items list --tenant <tenant>
```

Each line begins with the document's ID. A payment whose posting the ledger refused
or found in conflict does not count as paid; one still waiting for the ledger does.
The list says after such a document how much is not booked, and `outbox list`
shows why.

## Remove one

```sh
books open-items remove --tenant <tenant> --document <id>
```

The document is marked as removed. A removal is not undone: importing the file
again stores a new document. A stored bill keeps what it said about its tax
invoice, whatever a later file says.

## Record a tax invoice that arrives later

When the tax invoice of a `not_held` bill arrives, record the day from which it is
held, today or earlier:

```sh
books open-items supply-info --tenant <tenant> --document <id> --held-on 2026-05-04
```

The record is made once and is not changed, so check the day. In a return the tax
of such a bill counts on the later of the day it was paid and the day the invoice
was held. Where that day lies in a period already filed, it is a late item.

## Your own column names for open items

`open-items import --mapping` takes JSON that names your columns, as for the
[chart](chart-and-opening-balances.md#your-own-column-names):

```sh
books open-items import --tenant <tenant> \
  --mapping '{"all":"invoice","number":"Invoice","party":"Customer","date":{"column":"Issued","format":"DD/MM/YYYY"},"account":"Account","gross":"Total","tax":"GST","code":"Tax rate","codes":{"GST on income":"standard_sale"}}' < unpaid.csv
```

| Key | Meaning |
|---|---|
| `number`, `party`, `account`, `gross` | The columns, all needed. |
| `date` | `column`, and `format`: `YYYY-MM-DD` (when left out) or `DD/MM/YYYY`. Under either, the parts may be separated by `/`, `-` or `.`. `due_date` is read in the same format. A date such as `29 Dec 2026` is read with either. |
| `kind` or `all` | `kind` is the column that tells invoices from bills. For a file of one sort, `all` is `invoice` or `bill`. |
| `due_date`, `tax`, `code`, `supply_info` | Columns, each optional. |
| `kinds`, `accounts`, `codes`, `supplies` | What your file says, mapped to `invoice` or `bill`, to a code of the chart, to a tax code from `tax show`, and to `held` or `not_held`. A value the map does not name is read as written. A map needs the column it maps. |
| `skip`, `ignore` | As for the chart. |

A bill line with tax needs `supply_info`, as in [The file](#the-file): where your file
has no such column, add one. In your `kind` column `invoice` and `bill` are read in any case. Headings
and maps are matched, and columns not named are listed, as for the chart. A `$` before the digits of `gross` and `tax` is read in NZD books. A
mistake names our column, not yours. A date not in the format given is refused as
a bad date. Everything else is judged as in [The file](#the-file), and nothing is
guessed: an unknown tax code or account is refused by name.
