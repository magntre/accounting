# Commands

The `books` service of the [installation bundle](../../deploy/README.md#books)
takes a command as its argument. Tried on commit `c628faf2`, 2026-12-28:
the commands that only read, and some that write, not every one.

The image is built with `docker build -f apps/accounting/Dockerfile .`; with
`--build-arg ACCOUNTING_COMMIT=<commit>`, its exports name that commit.

| Command | What it does |
|---|---|
| `migrate` | Brings the schema up to date, then stops. |
| `check` | Checks the database the server would use, and changes nothing. |
| `serve` | Runs `check`, then serves the browser interface until `SIGTERM` or `SIGINT`. |
| `setup --tenant T --country NZ --currency NZD --time-zone Pacific/Auckland` | Creates the tenant's ledger and books, with the account `OPENING` for opening balances. `--name` gives the books the business's name. |
| `books name --tenant T` | Shows the business name, and with `--name` changes it. An owner can also change it in the browser, under Settings. |
| `accounts import --tenant T` | Reads a chart of accounts from standard input. |
| `opening-balances --tenant T --date D` | Reads opening balances from standard input, and with `--book` sends them to the ledger. |
| `opening add --tenant T` | Adds balances in EUR or USD to books whose opening balances are booked, at the same date. With `--book` sends them to the ledger. |
| `books ledger-check --tenant T` | Reads the books' trial balance from the ledger, to show that these settings can. Changes nothing. |
| `books settled-check --tenant T` | Compares the day each invoice and bill is marked as paid in full with what its payments add up to, names up to 100 that differ and exits with 1 if any do. Changes nothing. |
| `compare trial-balance --tenant T --date D --mapping JSON` | Compares the books with a trial balance of another system read from standard input. See [comparing a trial balance](parallel-run.md). |
| `compare gst-return --tenant T --period-end D --boxes 5=N,11=N,15=N` | Compares the boxes of another system's GST return with what a preview here would show. Keeps and records nothing. See [a GST return](parallel-run.md#a-gst-return). |
| `books export --tenant T --out F` | Writes everything the business owns to a new file. See [export everything](export.md#export-everything). |
| `books restore --tenant T --from F` | Puts an export back into a tenant with no records. See [restore from an export](restore.md). |
| `reverse --tenant T --posting KEY` | Shows what would undo a booked posting, and with `--book` sends it to the ledger. |
| `bank add --tenant T --account CODE --label L` | Makes an account of the chart a bank account, with its file mapping read from standard input; `--currency EUR` or `USD` makes it a [foreign currency account](bank-accounts-and-coding.md#foreign-currency-accounts). |
| `bank mapping --tenant T --account CODE` | Replaces that mapping. |
| `bank owing --tenant T --account CODE` | Marks an account in EUR or USD as one that can owe money, such as a credit card or an account with an overdraft. `--off` takes the mark off an account that never went below zero. `bank add --can-owe` sets it at once. |
| `bank list --tenant T` | Lists the bank accounts. |
| `bank feed --tenant T --account CODE --sub S` | Binds a bank feed to the account; `--unbind` instead of `--sub` removes it. |
| `bank import --tenant T --account CODE` | Reads a bank's CSV file from standard input and shows its lines; with `--save` stores the new ones. |
| `bank lines --tenant T --account CODE` | Lists the stored lines, then what the feed last sent. |
| `bank remove-upload --tenant T --upload ID` | Marks the lines one `--save` of a file stored as removed. |
| `bank exclude --tenant T --line ID --reason R` | Marks a line as not counting; `bank include` undoes it. |
| `bank same --tenant T --line ID --as ID` | Says that a held line is one already stored, the `--as` line. |
| `bank different --tenant T --line ID` | Says that a held line is its own, so that it counts. |
| `bank code --tenant T --line ID` | Shows how a line would be booked from the parts on standard input, and with `--book` books it. |
| `bank convert --tenant T --line ID --with ID` | Shows how money taken from one account and put into another of another currency would be booked, and with `--book` books it. `--line` is the line the money left, `--with` the line it arrived on. The booking is dated the later of the two lines, and between two foreign currencies it is valued at the rate of that date for the currency bought. `--apart` allows lines more than 5 days apart. `bank undo` on either line reverses the whole conversion and frees both. The booking is keyed by the line the money left, and both lines show that key. |
| `bank undo --tenant T --line ID` | Shows what would undo a coded line, and with `--book` books the reversal. |
| `open-items import --tenant T` | Reads unpaid invoices and bills from standard input and shows their totals; with `--book` stores them. |
| `open-items gst --tenant T` | Shows the GST of unpaid items that the opening balances do not hold on the [unpaid account](open-items.md#gst-on-unpaid-items), and with `--book --difference=X --from CODE` moves it there. |
| `open-items list --tenant T` | Lists them. |
| `open-items remove --tenant T --document ID` | Marks one as removed. |
| `open-items supply-info --tenant T --document ID --held-on D` | Records from which day the tax invoice of a bill is held. |
| `bills repeat --tenant T --id ID` | Stores a [repeating bill](#repeating-bills) from standard input; with `--revision` changes one. |
| `bills repeats --tenant T` | Lists them. |
| `bills due --tenant T` | Makes the drafts that are due. |
| `bills stop --tenant T --repeat ID` | Stops one; the drafts it made are kept. |
| `outbox list --tenant T` | Lists what was saved for the ledger, with its state. |
| `outbox deliver --tenant T` | Sends what is still pending. |
| `outbox run --tenant-file F` | Keeps sending what is pending, for the tenant whose id the file holds, until `SIGTERM` or `SIGINT`, and makes the draft bills its [repeating bills](#repeating-bills) have due. |
| `outbox check --tenant T` | Exits with 1 when a posting has been pending for over 10 minutes. Changes nothing. |
| `outbox verify --tenant T` | Compares what was booked with the ledger, and changes nothing. |
| `users add --tenant T --provider P --name N` | Adds a user and prints a one-time code. |
| `users code --tenant T --user U` | Prints a new code for a user who is neither linked nor disabled. |
| `users list --tenant T` | Lists the users, and who linked. |
| `users authenticator --tenant T --user U` | Prints a [set-up code](sign-in-and-users.md#set-up-codes-for-the-authenticator) for a linked user's authenticator app. |
| `users unlink --tenant T --user U` | Removes the link to the sign-in account, signs the user out and ends their [assistant connections](browser-interface.md#ai-assistants). |
| `users disable --tenant T --user U` | Shuts the user out for good, assistant connections included. |
| `users reseal --tenant T` | Seals the authenticator secrets under the first key of the key file, to [change the key](../../deploy/README.md#the-web-server). |
| `assistants list --tenant T` | Lists the [assistant connections](browser-interface.md#ai-assistants). |
| `assistants withdraw --tenant T --connection ID` | Ends one of them. |

Every command but `migrate` and `books restore` runs the checks of `check` first. `setup`, `accounts
import`, `opening-balances`, `opening add`, `reverse`, `outbox deliver`, `tax post-rounding` and the `users` commands
that change something accept `--by NAME`, as do `books export`, `books restore`, `books name`, the `bank` commands that change something, `open-items gst`, `open-items supply-info`, `tax set`, `tax mark-external`, `accounts role`, `gateways set`, `assistants withdraw` and the `bills` commands that change something.
Only the `users` commands, `assistants withdraw`, `setup` with `--name`, `books name`, `tax set`, `accounts role`, `gateways set`, `tax mark-external`, `tax post-rounding`, `open-items gst`, `open-items supply-info`, `books export`, `books restore`, `bank code`, `bank convert`, `bank undo`,
`bank import`, `bank remove-upload`, `bank exclude`, `bank include`, `bank same`, `bank different`, `bills repeat`, `bills due` and `bills stop`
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
refused the database, `4` a comparison found a difference. A command that saves an entry also exits
with `0` while the entry is saved but [on its way to the books](ledger.md).

## Repeating bills

A repeating bill makes a draft bill on its day. It never approves or books anything: a person checks
each draft, fills in the supplier's number and approves it. `bills repeat` reads JSON like this:

```json
{ "supplier": "Example Supplier", "currency": "NZD", "day": 31, "everyMonths": 1,
  "first": "2027-01-31", "last": null, "dueDays": 14,
  "lines": [{ "account": "400", "amount": "11500", "taxCode": "standard_purchase", "tax": "1500" }] }
```

`--id` is a new UUID that you choose, so that running the command again stores nothing twice.
`last` and `dueDays` may be `null`. Amounts are in cents. `reference` and `note` are optional and go on every draft. A day past the end of
a month is its last day.

`outbox run` makes every draft due up to today, in the books' time zone, when it starts and then about
once an hour, for the business whose id its file holds, and records `repeating bill` as who made it. A
day missed while it was off is made afterwards. `bills due` does the same at once, for any business,
and is the only way for a business that `outbox run` does not serve. A template makes one draft a month at most,
and a discarded draft is not made again. A first date in the past needs `--past`, and may have at most
60 drafts due, today's included. `bills repeats` shows each one with its JSON. To change one, send the whole JSON, edited, with the
`--revision` shown: a field left out is empty. The drafts
already due are made first, as the repeating bill was, and the change applies from this month: a month
that has its draft keeps it, and one without gets it on the new day, even a day already past. A stopped one is not changed. Accounts and tax
codes are checked when a draft is approved, not when the repeating bill is stored.
