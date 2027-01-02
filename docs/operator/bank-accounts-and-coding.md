# Bank accounts and coding

The commands use `books` and `$MAGNTRE_HOME` as set up under
[Books](../../deploy/README.md#books) for the installation bundle. `<tenant>` is
the id in `$MAGNTRE_HOME/tenant`. Tried on commit `7aede660`, 2026-12-27, with
files and commands only: no payout from a gateway, no line from a bank feed and no
locked period.

## Bank accounts and statement files

### Add a bank account

```sh
books bank add --tenant <tenant> --account 100 --label Cheque < mapping.json
```

A bank account is one asset account of the chart, or a liability account for a
card, in the books' home currency unless `--currency` says `EUR` or `USD`. No
account number is kept. `--kind call` or `--kind term` may mark a deposit account;
it is only listed so far.

All bank accounts of the books start on the same first date, the first day whose
lines count. Enter the opening balances first: that date is then the day after
theirs, since the balances hold everything before. Books with no opening entry
need `--first-date D` for their first bank account, and an opening entry booked
later must be dated the day before D. The first date cannot be changed.

To see the accounts, and the lines of one with the id of each line and of its
upload:

```sh
books bank list --tenant <tenant>
books bank lines --tenant <tenant> --account 100
```

### The mapping

The mapping says how to read the bank's CSV file:

```json
{
  "skip": 0,
  "date": { "column": "Date", "format": "DD/MM/YYYY" },
  "amount": "Amount",
  "description": ["Payee", "Particulars", "Code", "Reference"]
}
```

| Key | What it says |
|---|---|
| `skip` | The number of rows above the heading row, at most 100. Columns are found by their names in that row, and others are ignored. |
| `date` | The column, and its format: `DD/MM/YYYY`, `MM/DD/YYYY` or `YYYY-MM-DD`. The parts may be separated by `/`, `-` or `.`, the same one twice, and the day and the month may be one digit. In the first two a year of two digits written with `/` is read as 20yy. A day with an English month name, such as `29 Dec 2026`, is read with either. |
| `amount` | One column, where money in is positive, with or without `+`, and money out has a `-`. Or two, as `{ "in": "Credit", "out": "Debit" }`: each row fills one, money in without `-`, money out with or without it but the same way through a file (`mixed_minus`, on the rows of the smaller group, or on a tie those with the `-`). A zero beside an amount counts as empty; zeros alone are a line of zero. Commas between thousands are allowed, and at most two decimals. |
| `description` | 1 to 10 columns, joined in that order, at most 500 characters. |

To replace the mapping:

```sh
books bank mapping --tenant <tenant> --account 100 < mapping.json
```

### Foreign currency accounts

A foreign currency account needs an account of the chart that has no postings.
Its statements are read in its currency, and its lines are coded as
[foreign money](#lines-in-a-foreign-currency). Its opening balance is a row of
the opening balances file with `currency` and `home_value`, the value in home
money from the old books; see [Opening balances](../guide/opening-balances.md#money-in-us-dollars-or-euros).

Once it holds lines, do not go back to a version from before foreign currency
accounts: that version would code them as home money. Once one of those lines is
coded, do not go back to a version from before their coding either: its undo
would leave the carried value behind.

### Import a statement

1. Read the file and check what it would add. Nothing is stored yet:

   ```sh
   books bank import --tenant <tenant> --account 100 < statement.csv
   ```

2. Store the `new` rows:

   ```sh
   books bank import --tenant <tenant> --account 100 --save < statement.csv
   ```

The file is UTF-8, of at most 5,000 rows and `ACCOUNTING_BANK_FILE_BYTES` (1048576
unless set). Every row below the heading must be a line, so remove a footer first.
Rows of zero and rows before the first date are counted and left out. A mistake
names its row, and the column where one is at fault, never the value, and no line
is shown. The file itself is not kept, only its SHA-256.

Lines have no id from the bank, so rows are matched by date, amount and
description, ignoring case. Each row is marked:

- `new`: no stored line matches.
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
twice.

### Take lines back

A wrong upload is taken back whole. The upload's id is shown by `--save` and by
`bank lines`:

```sh
books bank remove-upload --tenant <tenant> --upload <id>
```

Its lines stay in the database, marked, and no longer count. The command refuses an
upload with a coded line: take the coding back with
[`bank undo`](#coding-a-bank-line) first. It also refuses one with a line that a
feed sends too, whose lines are excluded one by one instead, and an upload that is
removed already.

One line that is not real money or is a duplicate is excluded, with a reason:

```sh
books bank exclude --tenant <tenant> --line <id> --reason "Test payment"
```

An excluded line still makes an equal row `known`. A coded line is not excluded
until its coding is taken back. To undo an exclusion:

```sh
books bank include --tenant <tenant> --line <id>
```

## Coding a bank line

```sh
books bank code --tenant <tenant> --line <id> --book < parts.json
```

A line is booked as one entry, dated as the line, from 1 to 50 parts that add up
to it. Money in is positive:

```json
[
  { "account": "610", "amount": "345.00", "tax": "outside" },
  { "account": "404", "amount": "-10.00", "tax": "standard_purchase", "supplyInfo": "held" }
]
```

`account` is a code of the chart. Where the books are
registered for GST on the line's date, each part names a tax code from `tax
show`, and none is chosen for you. `zero_sale` also takes a `reason`:
`exported_goods`, `service_to_non_resident`, `going_concern` or `land`. A purchase
with tax says whether the supply information is held: `"supplyInfo": "held"` or
`"not_held"`; where its tax rounds to nothing it may, and nothing is recorded.
The tax is taken out of the amount and goes to the account with the role `tax`.
That account itself is coded only with `outside`, for a payment to or from
Inland Revenue, and so is an account with the role `gateway_clearing`, for a
payout or a customer's payment. No part names an account with the role
`receivable`, `payable`, `tax_pending`, `tax_rounding`, `fx_clearing` or
`fx_result`, which only documents and the plugin's own postings move, or
`opening_balances`. Nor does a part name the account with the role `transfers`:
it names your other bank account, as below. The account with the role `sales` is coded like any other
income account, for a sale that has no invoice: an invoice a billing system sent
is already booked there, so code its payment to the gateway's clearing account.

### Money held for customers

Money a customer paid before there is an invoice for it goes to the account with
the role `money_held`. The part says in `held` what it is, and the coding names
the customer as its `contact`, with `--contact NAME` on the command line:

```json
[{ "account": "2220", "amount": "115.00", "held": "deposit", "tax": "standard_sale" }]
```

`deposit` is a deposit on a sale you have agreed. It takes the GST code of that
sale, one part for each code where the sale has several. Its GST counts on the
date of the line: it goes from the account with the role `tax_pending` to the one
with the role `tax`, and `tax_pending` shows it until the deposit is used on an
invoice. On the invoice and hybrid bases a taxed or zero-rated deposit is
refused: make the invoice first. `money` is money paid too much, paid by mistake
or paid with nothing agreed yet. It is outside GST and takes no other code. A
`voucher`, a voucher or prepaid right to buy, is not built yet, and neither is
bringing held money in with the opening balances. Undoing the coding takes the
held money and its GST back, once nothing of it is used or given back.
A part with no `held`, or one that is not one of these, is refused with
`held_kind`, and a coding of held money with no contact with `contact_needed`.
A `--contact` name that no contact has yet adds that contact.
A journal does not take this account, and the screens do not offer it yet: hold
money by coding its bank line on the command line or through an assistant.

An invoice made here for the same customer, in the same currency, can be paid
from the money, all of it or a part: `POST /api/sales/invoices/:id/held-uses`
with the signed-in session of a person who may write credits, and
`?dryRun=true` to see the entry first. An invoice sent by a billing system
cannot use it yet. `amount` is a string of minor units (cents) of the
invoice's currency.

```json
{ "id": "a new UUID", "date": "2027-04-02", "from": "id of the held money", "part": 1, "amount": "11500" }
```

`GET /api/sales/invoices/:id` lists in `held`, for a person who may write
credits, what can be used on it, and leaves `held` out when there is nothing. Each
entry has `from` and `part`, which go into the request as they are, `kind`
(`deposit` or `money`), `date` it was received and `left`, the money still usable
(`{ amount, currency }`, in minor units). The `id` is new for each use;
send the same request with the same `id` to try again, so that one use is not
booked twice. The day
is not before the money was received or the invoice dated. The invoice counts as
paid on that day. The GST the deposit counted comes off on the same day, at the
deposit's own code and in proportion to the part used, so that over both periods
the GST of the sale counts once. In US dollars or euro, the change in the home
value between the day the money was received and the invoice goes to the
exchange result. **Take back** on the invoice undoes the use, and so does
`POST /api/sales/invoices/:id/refunds/:payment/undo` with the use's `id` as
`:payment`, for a person who may undo codings. The money can be used again once
the books have the reversal.

Money given back to the customer is coded on the money-out line, to the same
account and with the same `contact`. `from` and `fromPart` say which held money
it is (the ids as listed in `held` on an invoice of that customer, both as text),
the amount has a minus, and there is no `held` or `tax`:

```json
[{ "account": "2220", "amount": "-46.00", "from": "id of the held money", "fromPart": "1" }]
```

Until held money is listed by customer, money of a customer with no invoice
that shows it in `held` cannot be given back.

All of it or a part can go back, never more than is left, from a line in the
currency it is held in, dated on or after the day it was received. The GST a
deposit counted comes off on the date of the line, at the deposit's own code and
in proportion to the part given back. In US dollars or euro, the difference
between the home value it arrived at and that of the money paid out goes to the
exchange result. Undoing the coding holds the money again.

### Money between your own accounts

For money moved to or from another of your bank accounts, name that account's
code, in one part that is the whole line (between accounts in a foreign currency
a bank fee may be a second part, below):

```json
[{ "account": "120", "amount": "-500.00" }]
```

It is booked against the account with the role `transfers`, never straight to
the other bank account, so each side is coded from its own line and nothing is
booked twice. No tax code is needed: where the books are registered it is
outside GST, and only `outside` is accepted if one is sent. Both accounts are in
one currency; accounts in different currencies are a
[conversion](#exchange-rates), booked with `bank convert` or in the browser from
either line, where the person chooses the other one.

Between two accounts in one foreign currency the money takes its value in the
home currency along, so nothing is gained or lost. Code the side that left first:
the arriving line is refused with `side_not_coded` until then. The value waits on
the `transfers` account and the arriving side takes exactly that. A bank fee is a
second part on an expense account, `-15.00` beside `1000.00` for a line of 985.00,
and is valued at the same rate. On the arriving line the transfer part is what
left, and comes first. The side that left is not taken back while the arriving side is coded
(`answered`). Money that left in one amount may arrive in several lines: each
names no more than is still on the way, takes its share of the value, rounded
half down, and the last takes what is left. A waiting side of exactly the line's
amount is taken before a larger one, which `other` names.

A side links to the other one when exactly one waits for it: the same two
accounts, the same amount the other way, at most five days apart. When several
do, the coding is refused with `which_side`, once for each with its line id: say
which in `other`, the id of that bank line. A line named in `other` may be further apart. A coding that is undone,
or that the ledger refuses or holds differently (`conflicted`), no longer counts,
and the other side waits again.

A part that pays an open invoice or bill names it instead of an account, by the id
that `open-items list` shows, and takes `document` and `amount`:

```json
[{ "document": "<id>", "amount": "-400.00" }]
```

The amount is signed as the line is: money in pays an invoice, money out a bill,
at most what is outstanding, one part for each document. It is in the line's
currency, which is the document's own, except for
[one in EUR or USD paid from a home currency account](#paying-a-document-in-eur-or-usd). A sales invoice credited for
more than was still owed has money to give back: money out names it, at most that
amount, which takes back from `tax` the tax on what is returned. An invoice
another system sent is [refunded on the invoice](../guide/credit-notes.md#money-paid-back-through-a-payment-gateway), out of a gateway clearing
account.
Paying moves `receivable` or `payable` and, where the
document has tax, the share of it that now falls due from `tax_pending` to `tax`.
A bill whose supply information is not held is
warned about. The payment still moves the tax to the tax account, so hold the
information before claiming it. `bank undo` takes the payment
back. A payment on a document refunded since is taken back only after the refund
(`refunded`).
A paid document is not removed.

Money for a sale already booked is not coded to sales, as the sale and its GST
are booked with the invoice. A customer's payment names the invoice it pays,
unless another system sent that invoice. Such a payment, and a payout of a
payment gateway, is coded to a clearing account with `outside`.

Without `--book` the entry and its tax are shown and nothing is written. A booked
line is never changed: `bank undo` books the reversal, and the line can be coded
again once the ledger has taken it. A line dated
[in a locked period](journals.md#in-a-locked-period) is coded, converted or
undone only with `--book-on`. A posting that the ledger refuses frees the
line. A held line is not coded, and a coded line is neither excluded nor removed.
A new tax setting starts after the last date with live tax or in a recorded
period.
If the ledger does not answer, the posting is saved, stays `pending`
([on its way to the books](ledger.md)) and `outbox deliver` sends it.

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
payment first.
A line is marked in the lists of lines when what it books in a foreign currency
account is dated before money that had already been taken out of that account when
it was coded, whatever the line's own currency: what was booked earlier stays.

A bank account in `EUR` or `USD` marked with `bank owing`, such as a credit card
or an account with an overdraft, may take out more than it holds. What is owed
beyond that is carried at the line's rate. Money in while it owes, a repayment, a
refund or a conversion into it, releases the debt at its weighted average, and the
difference goes to `fx_result` at once; what is over past zero is held at its own
value. A repayment from another account of the same currency takes both at what
they carry. `bank undo` of money in is taken even when it was used since. That the
part of a debt repaid counts at once is our reading of how to keep books, not
advice about income tax: ask whoever prepares your return. Opening balances below
zero are not built yet.

A payout from a gateway clearing account into the bank account of the same
currency is coded to that account, with the amount taken out of it. It is your
own money moving, so it keeps the value the gateway account carries it at and
makes no gain or loss. A fee kept from the payout is a second part with a minus
amount, converted at the line's rate; only the difference between that and the
value carried goes to `fx_result`. A payout can hold part payments of invoices
that are not closed yet, which the billing system has not sent, so it may take
more than the gateway account holds. A payout that takes all it holds now, or
more, takes all the value it carries. One that leaves money in the account never
takes all its value: where it would, as a payout coded late can, it is valued at
the average of what is held now. Beyond what is held the account goes below zero,
the plan says so, and what was not held is valued at the payout's own rate: on a foreign
line the line's rate, and in the home currency the rate the payout itself shows.
When payments booked later bring the balance back to zero or above, the value
left over goes to `fx_result`. A value left on a balance of zero, which a payment
the ledger refused can leave behind, goes there with the next payment. This goes by the order they are booked in,
whatever their dates: a payment the billing system sends late is often dated
before the payout that held it. A payment the ledger has not taken yet still has
to be sent first. Money put into a gateway account from a foreign line is the
whole line, one part with a minus amount. The gateway account takes it at the
value the bank account gives up, so it makes no gain or loss, except where the
gateway account was below zero: what that brings back to zero leaves a difference
for `fx_result`, as above.

These are not built and are refused: a second gateway part; money put into a
gateway account beside another part; a payout between two foreign currencies; and
paying a document in another currency than the line's, except
[from a home currency account](#paying-a-document-in-eur-or-usd). So is
paying a document on a line that draws more from a gateway account than arrived.

#### Paying a document in EUR or USD

An approved bill in EUR or USD, or an invoice in one of them loaded as an
[open item](open-items.md#documents-in-another-currency), is paid from a bank
account in its currency, with `document` and `amount` as above, or from a home
currency account. From the home currency account `amount` is what left or
reached it, and `settles` what that pays of the document, in the document's
currency and with the same sign:

```json
[{ "document": "<id>", "amount": "-165.00", "settles": "-100.00" }]
```

The document gives up its share of the home value it was booked at, worked over
everything paid so far, so the payment that clears it gives up what is left. The
difference from what was paid or received goes to `fx_result`. From or into a
foreign currency account that is the value the account gives up for a bill, and
the value at the rate of the line's date for an invoice, which the account then
carries. Tax that falls due on payment keeps the document's rate.

A payout into the home currency account is coded on that line with one part for
each currency the gateway paid out. `amount` is what arrived for it, in the home
currency, `currency`
and `taken` what left the gateway account. `fee` is what the gateway kept of
that, in the same currency. A part with a fee also has `feeAccount` and, when
registered, `tax`, with `reason` and `supplyInfo` as that tax code needs them. A
part for a payout without a fee leaves `fee` out and has none of those:

```json
[{ "account": "620", "amount": "1571.40", "currency": "USD",
   "taken": "1000.00", "fee": "30.00", "feeAccount": "404", "tax": "exempt" }]
```

The fee is converted at the rate the payout itself shows, 1571.40 for 970.00, so
30.00 is 48.60, rounded to the nearest cent with a half going down. What the gateway account carried for the 1,000.00, less what
arrived and the fee, goes to `fx_result`. A part with a minus amount for a fee
charged in the home currency is coded as on any line, and the parts add up to
the line.

The [page](../guide/coding-bank-lines.md) writes the same part: it asks what the
gateway paid out once the books hold EUR or USD in the gateway account.

## Exchange rates

EUR and USD rates come from a file you make or are typed. Nothing is fetched.

```sh
books rates import --tenant <tenant> < rates.csv
books rates add --tenant <tenant> --currency USD --date 2026-03-31 \
  --quote home_per_foreign --rate 1.6 --source 'typed from the statement'
books rates list --tenant <tenant>
books rates list --tenant <tenant> --currency USD --date 2026-04-02
```

The file is UTF-8 CSV with the heading row `date,currency,quote,rate,source`, of at
most 2,000 rows and 262144 bytes. A date is `YYYY-MM-DD` and not after today in the
books' time zone. The currency is `EUR` or `USD`. The quote says which way round the
rate is printed: `home_per_foreign` is the home currency one foreign unit is worth,
`foreign_per_home` the foreign units one unit of the home currency is worth. The
number printed is kept, not its inverse, with at most 10 digits on each side of the
point and a digit on both sides of a point. The source is 1 to 200 characters saying
where it came from.

A file with a mistake is refused whole, naming the rows at fault: the first 20
mistakes, or every row when the only trouble is big steps. A currency and date comes once in a file. A rate already held as given is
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
the limit. It answers the counts `added`, `corrected` and `unchanged`, and in
`replaces` each rate that takes the place of another on its date, with what was held
in `was` (`quote`, `rate`, `source`). A dry run answers what a load would do at that
moment, without writing. The same file sent again answers everything as unchanged
and `replaces` empty, so keep the first answer if you want that list. A refused file names each row and a
code in `error.details`: `rate_change` is the one `confirm=true` accepts, and every
other needs the file, the settings or the books put right.

`GET /api/rates?currency=USD` lists the rates of a currency, newest first, 100 dates
that have a rate at a time. `next`, when it is not null, is the `before` to ask for
the older ones with. A currency or `before` it cannot read answers 400. The
[Exchange rates](../guide/exchange-rates.md) page reads that list and posts to the import.
`serve` reads the [rate settings](database-and-settings.md#settings) and does not start on one it
cannot read.

## The position at a date

```sh
books fx position --tenant <tenant> --date 2026-03-31
```

It prints, as CSV, one line for each bank or gateway clearing account in another
currency and each of receivables and payables per currency: the balance at the end
of the date, the value the books carry it at in New Zealand dollars, the rate of
that date with the day and source of the rate, the value at that rate, and the
difference. A difference above zero is a gain and below zero a loss, so a payable
that would now cost more is below zero. A last line totals the differences.
What is owed to suppliers is shown as a positive balance, and a balance of zero
that carries nothing has no line.

Nothing is posted and no income tax is worked out. If income tax spreads the
difference over years, the accountant does that from these figures. A currency with
no rate for the date or the days before it refuses the whole report.

The figures are read from accounting's own records, not from the ledger. A posting
the ledger refused or holds differently is left out, and the note column counts the
postings up to the date that are not booked. A posting still waiting for the ledger
is in the figures. Open documents are those loaded or booked with a date up to the
one asked. A bill, a bank line or a payment booked on a day after the one asked, because
its own day was locked, is left out, as the ledger's balances leave it out.

## Checking the clearing account

```sh
books fx check --tenant <tenant> --date 2026-03-31
```

Every amount in another currency is booked against the `fx_clearing` account, so
at any date that account holds the other side of the foreign bank and gateway
balances and of what is owed in each currency, and in New Zealand dollars the
value the books carry them at. The command reads that account's balance from the
ledger, compares it with accounting's own records and names each currency where
they differ, ending with exit code 4. It changes nothing.

It also lists what was booked at a rate that the table has since corrected, which
is not a failure: a booked figure stays. A posting that is not booked yet is in
the records and not in the ledger, so the command names those too. The ledger and
the records are read one after the other: if something was being booked at that
moment, run it again. Run it with
today's date: something booked on a later day than its own can differ at the
dates between.
