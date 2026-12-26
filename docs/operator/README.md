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
| `books settled-check --tenant T` | Compares the day each invoice and bill is marked as paid in full with what its payments add up to, names up to 100 that differ and exits with 1 if any do. Changes nothing. |
| `books export --tenant T --out F` | Writes everything the business owns to a new file. See [export everything](export.md#export-everything). |
| `reverse --tenant T --posting KEY` | Shows what would undo a booked posting, and with `--book` sends it to the ledger. |
| `bank add --tenant T --account CODE --label L` | Makes an account of the chart a bank account, with its file mapping read from standard input; `--currency EUR` or `USD` makes it a [foreign currency account](bank-accounts-and-coding.md#bank-accounts-and-statement-files). |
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
| `bank convert --tenant T --line ID --with ID` | Shows how money taken from one account and put into another of another currency would be booked, and with `--book` books it. `--line` is the line the money left, `--with` the line it arrived on. The booking is dated the later of the two lines, and between two foreign currencies it is valued at the rate of that date for the currency bought. `--apart` allows lines more than 5 days apart. `bank undo` on either line reverses the whole conversion and frees both. The booking is keyed by the line the money left, and both lines show that key. |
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
Only the `users` commands, `assistants withdraw`, `setup` with `--name`, `books name`, `tax set`, `accounts role`, `gateways set`, `tax mark-external`, `tax post-rounding`, `open-items supply-info`, `books export`, `bank code`, `bank convert`, `bank undo`,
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

## Pages

- [The browser interface](browser-interface.md)
- [Sign-in and users](sign-in-and-users.md)
- [Routes for accounts, opening balances and bank lines](routes-accounts-and-bank.md)
- [Routes for sales, purchases and reports](routes-sales-purchases-and-reports.md)
- [Journals](journals.md)
- [GST returns](gst-returns.md)
- [Export everything](export.md)
- [Chart of accounts and opening balances](chart-and-opening-balances.md)
- [Bank accounts and coding](bank-accounts-and-coding.md)
- [Open invoices and bills](open-items.md)
- [Earlier years and balance date](earlier-years.md)
- [Tax registration, account roles and payroll accounts](tax-and-account-roles.md)
- [A bank feed and a billing system](bank-feed-and-billing.md)
- [Core, ledger and delivery](ledger.md)
- [Database, settings and backups](database-and-settings.md)
- [Registering at a sign-in provider](sign-in-providers.md)
