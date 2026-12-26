# Open invoices and bills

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

## Your own column names for open items

`open-items import --mapping` takes JSON that names your columns, as for the
[chart](chart-and-opening-balances.md#your-own-column-names):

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
