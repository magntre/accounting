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
| `books export --tenant T --out F` | Writes everything the business owns to a new file. See [export everything](#export-everything). |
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

`serve` is one process that serves HTTPS itself, with TLS 1.3 and a certificate a
browser trusts. It takes no plain HTTP. It trusts no proxy header unless the
proxy is named, as under [Behind a proxy](#behind-a-proxy).

| Variable | Meaning |
|---|---|
| `ACCOUNTING_WEB_ORIGIN` | The address people use, such as `https://books.example`, with no path. |
| `ACCOUNTING_WEB_LISTEN` | Address and port to listen on, such as `0.0.0.0:8443`. |
| `ACCOUNTING_WEB_CERT`, `ACCOUNTING_WEB_KEY` | PEM files with the certificate (and its chain) and its key. The certificate must be for the origin's host. |
| `ACCOUNTING_WEB_ROOT` | The directory of the built interface, holding `index.html`. The image sets it to the interface it was built with. Everything in it is served; keep the certificate and key elsewhere. |
| `ACCOUNTING_WEB_JSON_BYTES`, `ACCOUNTING_WEB_CSV_BYTES` | Largest request body: 16384 and 262144 unless set. A compressed body is refused. |
| `ACCOUNTING_TENANT_FILE` | The file that names the one business whose bookings this installation delivers, the same as `outbox run --tenant-file` reads. The screens then say of any other business that nothing it books is sent. Unset, they say nothing of the kind. |
| `ACCOUNTING_WEB_FILE_QUOTA_MIB` | What the files of one set of books may take together, in MiB: 2048 unless set, at most 3072 until the export can be larger. From four fifths of it the answers about files say it is nearly full. Files are kept and never deleted. |
| `ACCOUNTING_WEB_REQUEST_SECONDS`, `ACCOUNTING_WEB_HEADERS_SECONDS` | Time to receive a request and its headers, at most 3600: 30 and 10. The second is not more than the first. A file upload is given longer, by its declared size. |
| `ACCOUNTING_WEB_SIGNIN_PER_ADDRESS` | Sign-ins started a minute from one address (IPv6: one /64), which is also the most one-time codes that address can try: 10. Over it the answer is 429 with the seconds to wait in `Retry-After`. Returns from the provider have their own limit, six times this, and over that one the person is sent back to the sign-in page to wait a minute. |
| `ACCOUNTING_WEB_API_PER_SESSION` | Requests a minute one signed-in session may make: 300. Over it the answer is 429 with the seconds to wait in `Retry-After`. |
| `ACCOUNTING_WEB_API_PER_ADDRESS` | Requests under `/api` and `/healthz` a minute from one address, signed in or not: 1200. Everyone behind one office router shares it. Over it the answer is 429 with the seconds to wait in `Retry-After`. |
| `ACCOUNTING_WEB_CONNECTIONS`, `ACCOUNTING_WEB_CONNECTIONS_PER_ADDRESS` | Connections open at once, in all and from one address: 1000 and 200. Over either, a new connection is closed unanswered. A trusted proxy has only the first. |
| `ACCOUNTING_WEB_TRUSTED_PROXIES`, `ACCOUNTING_WEB_CLIENT_HEADER` | See [Behind a proxy](#behind-a-proxy). Unset, and no header is read. |
| `ACCOUNTING_SESSION_IDLE_MINUTES` | How long without a request before a session ends, to within a minute: 30, from 2 to 1440. |
| `ACCOUNTING_SESSION_HOURS` | How long after sign-in a session ends: 12, at most 168. |
| `ACCOUNTING_AUTHENTICATOR_KEY_FILE` | `serve`: the keys that seal authenticator app secrets, a line each of a name, a space and 32 random bytes in base64; the first seals. Keep it out of database backups; if it is lost everyone enrols again. Without it no app can be enrolled and journals by hand stay locked. |
| `ACCOUNTING_ASSISTANTS`, `ACCOUNTING_ASSISTANT_HOSTS` | `serve`: `on` serves the sign-in addresses for AI assistants, see [AI assistants](#ai-assistants): off unless set. The hosts are those an assistant may name itself from, separated by commas: `claude.ai,chatgpt.com`. |

A request body is read only once the
request is admitted. Four sessions are looked up at a time and 200 more requests
wait their turn, for at most five seconds; beyond that the answer is 429 with `Retry-After: 1`. A
connection that has not finished TLS in the headers time is closed. The bundle
also bounds the memory and the processes of the web server.

An expired certificate, or a key that is not its key, stops `serve` from
starting; under 14 days left is warned about, at start and then once a day while
it serves. The certificate and key are read again every minute, so a renewed
pair is served to new connections without a restart. A pair that cannot be read,
does not match, has ended or is for another host is logged, and the certificate
in use is kept. A new build of the interface takes effect at the next start. `GET /healthz` answers 200 when the
database answers and 503 otherwise, probes arriving together share one database
check, and like every request needs the host of the
origin, so a health probe sends that name. On a stop signal, requests under way
get up to the request time to finish; give the service manager at least as long
before it kills the process. Each request is logged as one line with a request id, the route, the
status and the time taken, the tenant and user ids of a session, and for a failure its error class and codes, never
its query, headers, body or an error's message.

### AI assistants

Not usable yet: there is no screen to allow an assistant on and nothing for one to call. Leave
`ACCOUNTING_ASSISTANTS` unset. With `on`, `/oauth/authorize`, `/oauth/token`, `/oauth/revoke` and
`/.well-known/oauth-authorization-server` answer. `/oauth/token` and `/oauth/revoke` are the only
requests that change anything without coming from the interface's own origin. One address may ask
`/oauth/authorize` as often as it may start a sign-in, and the others as often as `/api`; all
addresses together get ten times that. These four refuse in OAuth's own shape, `temporarily_unavailable` for a 429. Their tokens are looked up two at a time, apart from the
sign-in's own lookups; with 100 waiting, a further one fails and is logged as `LookupsBusy`. The server fetches the document an assistant names itself
with, over HTTPS from the allowed hosts only, so it needs that way out. It does not start with
`NODE_USE_ENV_PROXY`.

An assistant's sign-in ends at `/api/assistants/requests/<id>`, which sends the browser to the
screen that is still to come. Only a signed-in user can allow it, with a code from their
authenticator app, so the server does not start with assistants on and no
`ACCOUNTING_AUTHENTICATOR_KEY_FILE`. A user holds at most five connections. Allowing and
cancelling are recorded in `events`, naming the assistant and the access.

### Visitors' addresses in the log

A request's line also has the visitor's address (IPv6: its /64) in two cases
only ([ADR 0015](../adr/0015-addresses-in-the-log.md)):

- every sign-in started and every return from a provider, whether it works or
  not;
- a request refused as `unauthorized`, `forbidden`, `too_many_requests`,
  `too_large`, `wrong_host`, `wrong_origin` or `unsupported_media_type`.

A connection closed for being one too many from its address is logged as
`{"refused":"connections","address":"…"}`, once a minute for an address. Other
requests are logged without an address, and a failed TLS handshake is not logged.
Behind a [trusted proxy](#behind-a-proxy) it is the address the proxy gives for
the visitor.

The addresses are there to see who is guessing or flooding, and to block them.
The bundle keeps five log files of 100 MB a service and drops the oldest, so an
address stays until that much has been written after it, however long that takes.
A copy you make of the logs is yours to limit.

To see the busiest addresses, and then block one on the server's firewall (Linux,
with the port published by Docker):

```
docker compose -p magntre --env-file /etc/magntre/images.env -f deploy/compose.yaml logs --no-log-prefix accounting | grep -o '"address":"[^"]*"' | sort | uniq -c | sort -rn | head
sudo iptables -I DOCKER-USER -s 203.0.113.7 -j DROP
```

Check first that the address is not your own proxy's: it is what gets logged when
the proxy is not set as trusted or sends no visitor address. An IPv6 entry is
already a range, such as `2001:db8:1:2::/64`; block it with `ip6tables`. Behind a
proxy, block the address at the proxy instead. The rule is gone after a reboot;
`sudo iptables -L DOCKER-USER -n` lists the rules, and the same command with `-D`
in place of `-I` removes one.

### Behind a proxy

Behind a proxy or an access service every visitor comes from its address, and
the limits by address would be one limit for everyone. Name it in
`ACCOUNTING_WEB_TRUSTED_PROXIES`, as addresses or ranges with commas between,
and in `ACCOUNTING_WEB_CLIENT_HEADER` the one header in which it gives the
visitor's address, such as `X-Forwarded-For`. The header is read only on a
connection from one of those addresses, and only its last address, which is the
one that proxy added: the proxy must add or overwrite it, or visitors choose
their own address. The proxy also has to limit the connections of one visitor,
since its own are limited only in all. If the header is missing or holds no
address, everyone is counted as the proxy and shares its limits. Name a range no wider than the proxy's own, because
anyone inside it can claim to be anyone, and let nobody else reach the port.
The proxy connects by TLS 1.3, accepts the certificate, and sends the host of
`ACCOUNTING_WEB_ORIGIN` unchanged, or it is answered 421.

## Sign-in

People sign in at an OpenID Connect provider. `ACCOUNTING_SIGNIN_PROVIDERS`
names the providers, such as `google,microsoft`, and each name has its own
settings, here for `google` (a `-` in a name is `_` in its settings):

| Setting | Value |
|---|---|
| `ACCOUNTING_SIGNIN_GOOGLE_LABEL` | What the sign-in page calls the provider, at most 40 characters: its name unless set. |
| `ACCOUNTING_SIGNIN_GOOGLE_ISSUER` | The provider's https issuer address. |
| `ACCOUNTING_SIGNIN_GOOGLE_CLIENT_ID`, `..._CLIENT_SECRET_FILE` | What the provider gave when the server was registered there, the secret as a file. |
| `ACCOUNTING_SIGNIN_GOOGLE_TENANTS` | Only for a provider whose tokens name the user's directory (`tid`): the directory ids allowed, separated by commas. |

At each [provider](sign-in-providers.md), register a confidential web application with the redirect
address that `serve` prints at start, `<origin>/auth/callback`, and the scopes
`openid email`. An issuer for several directories has `{tenantid}` in the
address it publishes; then every token must carry a directory id and be signed
by a key of that directory. `serve` reaches a provider over https when it is
first used, waits 5 seconds, and after a failure to discover it does not try
again for 30. A sign-in that fails ends on `/signin?error=` with `signin_failed`
(start again), `provider_unavailable` or `unavailable` (try again shortly),
`not_linked`, `link_refused` or `user_disabled`. A new code does not help an
account that is already linked, which also gets `link_refused`: sign in without a
code, or sign in with another account.

## Accounts, opening balances and bank lines in the browser interface

The interface reads the chart of accounts and the opening entry, imports a
[chart](#chart-of-accounts) and books [opening balances](#opening-balances) from
the same files as the commands, each also as a dry run that writes nothing. It
also codes a bank line by the rules of `bank code`; that posting stays `pending`
until `outbox run` or `outbox deliver` sends it. To
book opening balances, `serve` needs the [ledger settings](#settings) the commands use and the
scopes `ledger.accounts` and `ledger.post` (and `ledger.read` for the reversal of
a pay run), and sends what is pending for the
tenant when an opening entry is booked. With neither `ACCOUNTING_CORE_ADDRESS`
nor `ACCOUNTING_LEDGER_ADDRESS` set it warns at start, and bookings stay pending
until `outbox run` or `outbox deliver`. With either set, it starts only with every ledger setting.
With `ACCOUNTING_LEDGER_ACCESS=read` it reads the ledger for the reports and sends
nothing, so `ledger.read` is enough and bookings stay pending until `outbox run`
or `outbox deliver`. Unset or `post`, it sends as above; any other value is
refused at start.

| Route | Takes |
|---|---|
| `GET /api/accounts`, `GET /api/opening`, `GET /api/bank/accounts`, `GET /api/postings/waiting` | Nothing. In `accounts`, one that a role or payroll takes has `reserved` true and cannot become a bank account; others have no such field. |
| `GET /api/menu/figures` | Nothing. What waits for somebody, each only for a person who may open its screen, and left out otherwise: `bankAccounts` with `toCode`, the lines still to code, and `held`, those waiting for a decision, `heldInvoices`, `refusedBookings`, `payRuns` with `held` and `notBooked`, and `gstReturn`, the next to file with `days` to its due date (negative once late, `null` with none or for a business not registered). |
| `GET /api/postings/refused` | Nothing. The 100 oldest bookings the ledger refused or holds differently that nothing has taken over, as `bookings`, with how many there are in `total`: each with `key`, `date`, `what`, `amounts`, `state`, `reason` and `action`. `state` is `refused`, or `conflicted` when the ledger already holds a different entry under the same reference: sending it again does not help, the books have to be compared. |
| `GET /api/bank/balances` | Nothing. Answers `date`, today in the books' time zone, and for each bank account `books`, the ledger's balance that day, debits less credits (`null` when this server is set up without the ledger), `bank`, the last balance a bank feed gave, with the sign the feed gave it, and when, and `pulledAt`. |
| `POST /api/bank/accounts` | JSON `code`, `label`, `mapping` as in [Bank accounts and statement files](#bank-accounts-and-statement-files), and if wanted `currency`, `EUR` or `USD`, `firstDate` and `kind`, `call` or `term`. Answers the `id` and the `firstDate`. Sent again it is refused (`account_taken`); `GET /api/bank/accounts` shows the account. Without `firstDate`, books with no opening balances that stand and no bank account yet refuse it (`first_date`), as they refuse a date that does not fit them. |
| `GET /api/bank/accounts/{id}/mapping`, `POST` the same | `GET`: nothing. `POST`: JSON `mapping`, which replaces it as `bank mapping` does. |
| `GET /api/bank/accounts/{id}/lines` | `before`: the `next` of the page before, to read older lines; `open=true` for only the lines still to code and the held lines that wait for a decision (they are decided through the line's `held` route before they can be coded), on each page. Each line says in `files` how many files are on it. With `open=true` and no `before`, also answers `open`, how many are still to code, and `held`, how many wait. |
| `GET /api/bank/lines/{line}/choices` | What a coding of the line may name: `accounts`, `taxCodes` with their reasons and whether a part with the code says `supplyInfo` (no codes while not `registered` on the line's date) and `documents`, the open invoices for money in or bills for money out in the line's currency, one owing exactly the line's amount first, then the oldest, 200 at most. Invoices another system sent are left out: a bank line does not pay them. `last` is what the latest coding of a line with the same bank text and direction used, or `null`: its `contact` (or `null`), and its `account`, `tax` and `reason` where it had exactly one and paid no document. Nothing is booked from it. |
| `POST /api/bank/lines/{line}/coding/plan` | JSON `parts`, as [`bank code`](#coding-a-bank-line) takes them. If wanted `contact`, `{"id": …}` or `{"name": …}` (1 to 200 characters), and `note`, one line of at most 500 characters. Writes nothing and answers `plan`, what saving would book; in it a name that no contact has yet comes with `id: null`. An `amount` in `parts` is a decimal string such as `"-10.00"`; the answered amounts are in minor units. |
| `POST /api/bank/lines/{line}/coding` | JSON `parts`, the `plan` of the dry run and the same `contact` and `note`: leaving one out or changing it is `plan_changed`. A `name` uses the contact with that name, ignoring case, spaces at the ends and repeated spaces (of several, one typed here before a sent one), or makes one. Books only that: 409 with the detail `plan_changed` if it has changed (plan again), or `coded` if the line is coded, also by this same request sent before: `GET` shows that coding. |
| `GET /api/bank/lines/{line}/held` | Nothing: in `candidates`, the lines a held line may be. |
| `POST /api/bank/lines/{line}/held` | JSON `same`, a candidate's `id` as `bank same --as`, or `null` as `bank different`. 409 if the line is not held (`not_held`), as when a decision is sent again; 400 if `same` is not a candidate (`not_the_same`). |
| `POST /api/bank/accounts/{id}/uploads?dryRun=true\|false&add=2,5` | A bank file as `text/csv`, up to `ACCOUNTING_WEB_CSV_BYTES`, read as `bank import` reads it. With `dryRun=true` nothing is stored; without it the file is stored, its `new` rows and the `known` or `possible` rows whose `row` is named in `add` (the header is row 1). Answers each row with its `verdict` as `bank import` marks it and whether it is `chosen`, the counts `zero` (rows of zero) and `early` (rows before the first date), and `upload`, `null` when nothing was stored, as when a saved file is sent again. |
| `GET /api/bank/accounts/{id}/uploads` | `before`: the `next` of the page before; an id that is no upload of this account answers an empty last page. Answers `uploads`, newest first and 50 a page, each with its `id`, the `{upload}` of the route that removes it, its `source` (`file` or `feed`), `at`, `removedAt`, how many `lines` it brought (without those since decided to be the same as another), how many of them are `excluded` or `coded`, and their first and last dates, `from` and `to`, both `null` without lines. |
| `POST /api/bank/uploads/{upload}/remove` | An empty JSON object. Removes an uploaded file as [`bank remove-upload`](#bank-accounts-and-statement-files) does and answers how many lines went. 409 while one of them is coded; 400 for a feed's lines (`feed_line`) or a removed upload (`no_upload`), which is also what a repeat gets after an answer was lost. |
| `POST /api/bank/lines/{line}/files` | One PDF, JPEG or PNG of at most 20 MiB as the body, with its `Content-Type` and `Content-Length`, and its name, percent encoded, in the header `file-name`. Stores the file and attaches it to the line, coded or not; the file stays on the line when a coding is undone. Answers its `id`, `added` (`false` when the books already held these bytes) and `storage`. 415 `unsupported_media_type` for another `Content-Type`, 413 `too_large` above 20 MiB, and 400 `refused` with the detail code `file_type` when the bytes are none of the three, `file_empty` or `file_quota`. Near the quota a repeat of an upload can be refused although the first one arrived; the line's list shows it. Two uploads at once for one set of books and four in all, the fourth only for books with none running; over that 429 with `Retry-After`. An upload slower than 64 KiB a second after the first 10 seconds is cut off. Photos are kept unchanged, with what they say about where they were taken. |
| `GET /api/bank/lines/{line}/files` | The files on the line, oldest first, each with `id`, `name`, `type`, `bytes` and `addedAt`, and `storage`: `usedBytes`, `quotaBytes` and `nearlyFull`. |
| `POST /api/bank/lines/{line}/files/{file}/remove` | An empty JSON object. Takes the file off the line; the file itself is kept. 404 when the line does not hold it, also on a repeat after a lost answer. |
| `GET /api/files/{id}` | The file as it was uploaded, as a download. |
| `POST /api/bank/lines/{line}/excluded` | JSON `reason`, 1 to 200 characters to leave the line out, or `null` to take it in again. 409 while the line is coded; 400 for an unknown line or one of a removed upload (`no_line`) or a reason that does not fit (`reason`). |
| `GET /api/bank/lines/{line}/coding` | Nothing: the coding of the line, with its `contact` (`id` and `name` as booked) and `note`, its state and the ledger's refusal, and in `undo` the state and refusal of its latest reversal, if any. |
| `POST /api/bank/lines/{line}/coding/undo` | JSON `key` of the coding. Books its reversal and answers `undo` with its state; sent again it books nothing more unless the ledger refused the reversal, which is then tried again, and for a coding whose reversal is booked it answers `booked` even if the line has been coded anew. A coding the ledger conflicted is refused with 400 (`not_booked`). 409 while the coding is `pending` (`coding_pending`) or if the line has no coding with this key that counts (`not_coded`). The line is coded again once the reversal is `booked`. |
| `POST /api/bills/{id}/supply-info` | JSON `heldOn`: what `open-items supply-info` records, for the bill with this `document.id`. Sent again with the same day it answers the same; another day, or a bill already held, is refused with status 400 and the detail `held_already`. |
| `POST /api/accounts/import` | The chart as `text/csv`; `dryRun=true` to write nothing. |
| `POST /api/opening` | The balances as `text/csv`; `date`; `dryRun=true`, or else `difference`: the `difference.amount` the dry run returned, signed and in minor units, which may be left out when it is `0`. |

A bank account is answered with its `currency`, that currency's `decimals`, the
`firstDate` its lines start on and its `kind`: `call`, `term`, or `null` when
none was given.

The lines of a bank account come newest first, 100 to a page. A later upload of a
day comes before an earlier one, and the lines of one upload keep the order of the
file or feed request: the last is the newest, unless its first date is after its
last, which makes the first the newest. A line keeps its place from when it was
first stored. `amount.amount` is
in minor units: money in is positive and money out negative. `{id}` is the
account's `id`, not its `code`. An excluded line is listed with `excluded`, the
reason as it was typed, otherwise `null`; lines of a removed upload are not
listed. `held` is `true` for a line from a bank feed that waits as a possible
duplicate and does not count. `next` is `null` on the last page, and belongs to
the account it was answered for. A `before` that is no such value answers 400;
an account the tenant does not have answers 404.

`coding` is `null` for a line with no coding that counts, and otherwise holds the
`state` of its posting: `pending`, `booked` or `conflicted`. A coding the ledger
refused no longer counts: `GET /api/bank/lines/{line}/coding` still shows it.
The plan and the save answer a refusal with the reasons `bank code` gives as
`error.details`, with status 409 for `coded` and `plan_changed` and 400 for the
rest. For the whole line: `bad_parts`, `no_line` for a line that is
not there, `excluded`, `held`, `gone`, `before_start`, `no_amount`, `sum`,
`bad_contact`, `bad_note` and `no_contact`. For
one part, with its `row` and `column`: `bad_amount`, `unknown_account`,
`account`, `unknown_document`, `twice`, `paid_already`, `outstanding`,
`tax_code`, `unknown-tax-code`, `tax-reason`, `supply_info`, `not-registered`,
`no_tax_account`, `no_role`, `paid` and `not-built`.

A refused file answers 400, 409 or 413 with `error.details`, each a `code` with
its `row` and `column` where it has them, the first 20 only. Rows and columns are those of the file.
The codes are `no_books`, `too_large`, `not_utf8`, `bad_quotes`, `bad_header`,
`too_many_rows`, `field_count`, `bad_code`, `repeated_code`, `bad_name`,
`bad_type`, `type_changed`, `bad_amount`, `unknown_account`, `both_sides`,
`bad_date`, `future_date`, `long_description`, `bad_add`, `nothing_to_book`,
`difference`, `opening_exists`, `reversal_pending`, `bank_first_date`, `pay_run_date`,
`journal_before_opening` and `history_covers` (an [imported year](#earlier-years)
ends after the opening date). `reversal_pending` passes once the reversal is booked.

The entry answered has one of the states of
[delivery to the ledger](#delivery-to-the-ledger). Sending the same file, date
and difference again books nothing new: it answers the same entry and sends it
again if it is still pending, so a request with no answer can be repeated.

## Journals

A journal is an entry made by hand, for year-end entries and residues. It is in
the home currency, is dated after the opening entry if there is one, its debits
equal its credits, and each of 2 to 50 lines names an account by `code`. Bank
accounts, the opening balances account and accounts that move only with
documents are refused. A line may name an account with the role `tax` or
`gateway_clearing`.

A line may carry a GST code in `tax`, with `reason` where the code asks for one,
when the business is registered on the journal date. The codes are those of
`tax show`, as for a bank line. The line's amount then includes
GST: the tax is booked on the account with the role `tax` and the rest on the
line's account. A sale code on a debit, or a purchase code on a credit, takes
tax back. A line with a purchase code and tax says `supplyInfo`, `held` or
`not_held`; tax marked `not_held` is not claimed, and to claim it later the
journal is undone and booked again under a new id: the old id still names the
journal that was undone. The tax is in the GST return of the journal date, on
either basis, in the boxes of its code and not in box 9, and undoing the journal
takes it out again. An account
with the role `tax` or `gateway_clearing` takes only the code `outside`. A line
without a code is in no GST return.

How GST on a journal is treated is to be confirmed by Inland Revenue.

```sh
accounting journal book --tenant T < journal.json
accounting journal book --tenant T --book --by NAME < journal.json
```

The first shows the journal and writes nothing. The file is JSON:

```json
{
  "id": "1b4e28ba-2fa1-4d2b-883f-0016d3cca427",
  "date": "2026-03-31",
  "reason": "Year end accrual",
  "lines": [
    { "account": "400", "side": "debit", "amount": "115.00", "tax": "standard_purchase", "supplyInfo": "held" },
    { "account": "820", "side": "credit", "amount": "115.00" }
  ]
}
```

`id` is a new UUID, `date` is in the books' time zone and `reason` is 1 to 200
characters on one line. An `amount` is a positive number as text, with at most
the currency's decimals. Who wrote a journal, when and why are kept with it.

A journal is booked as `acc:journal/{id}` and sent at once; what the ledger did
not take stays `pending` for `outbox deliver`. An `id` names one journal for
good: the same content, its lines in the same order, books nothing more, so a
command that did not finish can be run again; other content is refused. One the ledger refused is booked anew
under a new `id`. A booked journal is undone with
`reverse --posting acc:journal/{id}`, which books the opposite entry on the same
date.

In the browser, `GET /api/journals` lists them for who may read the books,
newest date first, 100 to a page; `before` takes the `next` of the page before.
Each has the `state` that `outbox list` shows, `refusal` with the ledger's
reason, and `undo` with the state of its reversal or null.

`POST /api/journals` books one, sent as the same JSON with the same rule for its
`id`, and `POST
/api/journals/{id}/undo` undoes a booked one. Both need the session unlocked
with an authenticator code, and are refused with `locked` until then. With
`dryRun=true` the first writes nothing and answers the date and the tax of each
line that has a GST code, the line counted from 1 as `row`. The tax is positive
for a sale code on a credit and a purchase code on a debit, and negative where
it takes tax back.

## GST returns

Nothing is sent to Inland Revenue from here: you file the return with them and
then record it. `POST /api/tax/returns/preview` answers the boxes of a return and
what is behind them. Each preview is kept, so that it can be filed by its `id`
while its items are still booked. It needs the `tax.returns.read` permission. It takes JSON
with `periodEnd`, the last day of a taxable period. Without it you get the last
one that has ended by today in the books' time zone, or the running one while
none has. A `periodEnd` that ends no period answers `refused` with the code
`period`, books not registered for GST `not-registered`, and any unknown field
`bad_request` with the code `field`.

`late` lists, by the recorded period they belong to, items no return has taken.
Each has the `advice` `include`, `amend` or `reason_needed`, and `included`. To
change what is taken, send `late` with `periodEnd`, `include` and, where asked,
a `reason` out of `lateReasons`.

`POST /api/tax/returns` records the return as filed and needs
`tax.returns.file`. It takes the `previewId`, which is the `id` of a preview, `filedOn` (the day Inland Revenue
got it, as `YYYY-MM-DD`: after the period ends and not after today in the books'
time zone), and may take a `reference` of up to 100 characters and
a `note` of up to 500. It records exactly what that preview listed and answers
what `GET /api/tax/returns` does: each record with its `state`, `filed`,
`external` or, after an amendment, `requested`, `accepted` or `declined`, and
unless it is `external` its `boxes`, `filedOn`, `reference` and `note`.
A period is recorded once, after it has ended, earliest first,
and if it starts after the opening balances, with every posting up to its end
booked. When box 15 differs from the tax of the items, the difference is posted
between the accounts with the roles `tax` and `tax_rounding`, dated the period
end. A difference over one cent for each taxed item needs a `note`. If the ledger
refuses that posting, no later return is recorded until the cause is fixed and
`accounting tax post-rounding --tenant <tenant> --period <end>` has sent it again.

It answers `refused`, status 400, with the code `no_preview` (preview again),
`period_open` (wait until the period has ended), `filed`, `earlier_period`
(record the earlier period first), `incomplete` (mark it as filed elsewhere),
`unsettled` (send it again once the ledger has booked the postings), `rounding`
(send a `note`), `filed_on` or `no_role` (give the roles). If an answer is lost,
sending the request again is safe: a period is recorded once. A `filed` answer
then means the period is recorded, not that your request is what recorded it:
read `GET /api/tax/returns` to see what is there, and which period is `next`.

`GET /api/tax/returns` lists every version of every return and says which period
is `next`. A period stands as its highest `version` whose `state` is `filed`,
`external` or `accepted`.

To change a recorded return you ask Inland Revenue to amend it, then record what
they did. `GET /api/tax/returns/<id>/untaken` lists what no return has taken up
to the end of that period, without purchases whose supply information is not
held, which cannot be claimed yet. `POST /api/tax/returns/<id>/amendments` takes
up to 1000 `dueIds` out of that list, `requestedOn` (the day you sent the request) and,
like filing, `reference` and `note`. It stores a new version, `requested`, whose
`boxes` are what you ask for; for a period filed elsewhere they, and its entries,
are the change only, and the record says `changeOnly`. `POST /api/tax/returns/<id>/outcome`, with the `id` of that version, takes
`outcome`, `accepted` or `declined`, and `decidedOn`. An accepted version counts
from then on and its rounding is posted. Declining frees its items. Both need
`tax.returns.file`; reading needs `tax.returns.read`. A period has one request
waiting at a time. Both calls answer the whole list, where the new version is
the one with the highest `version` of that period.

`requestedOn` is after the period ends and `decidedOn` not before `requestedOn`,
and neither is after today where the books are. An unknown id answers
`not_found`. A refusal has one of these codes: `requested` (a request is
waiting), `requested_on` or `decided_on` (the date is outside those bounds),
`unsettled` (try again once the ledger has booked the postings), `not_untaken`
(read the list again), `rounding` (send a `note`), `not_requested` (that version
is not a request), `decided`, `no_role` (give the roles), and `not-registered`
or `no_books` as for a preview. After a lost answer, `requested` or `decided`
says only that a request or an outcome is recorded: read the list to
see which one, also before asking again, because once a request is declined the
same one would be recorded anew. A return cannot yet be withdrawn, and an
amendment that Inland Revenue made differently cannot yet be recorded.

A period you filed elsewhere, such as one before these books, is recorded with
this command, earliest first, once it has ended and every posting up to its end
is booked. It stores no figures and takes what a preview of that period would
count without choices: the items that count in it and the late items included
by default. It leaves purchases whose supply information is not held:

```sh
accounting tax mark-external --tenant <tenant> --period 2024-09-30
```

It cannot yet be undone. `GET /api/tax/returns` lists what is recorded, newest first, and says
which period is `next`, `null` when the registration has no further one. A
recorded period is not previewed: asking for it answers `refused` with the code
`filed`, and without `periodEnd` you get the next one instead.

`GET /api/tax/returns/<id>` (`tax.returns.read`) answers one recorded return
with what it was made of: `lines`, and `late`, the items of earlier periods it
took, under their `period`, each with the `reason` given or `null`. An item
keeps the `date` it was counted on when the return was recorded. For an
amended version they include the items of the versions that count before it.
`GET /api/tax/returns/<id>/export` (`tax.returns.export`) answers the same as
CSV. Its columns are named in its first row, and the column `row` says what each
line is: `version`, `state`, `change only`, `filed on`, `requested on`, `decided on`,
`reference`, `note`, `box`, `entry` or
`late entry`, whose `period start` and `period end` are those of the earlier
period. Its amounts are in dollars with two decimals, not in cents as in the
JSON. Both answer `not_found`, status 404, for an id that is no return of
yours. Tax records must be kept for seven years: keep this file with the backups.

An item booked into a recorded period afterwards is in `late` of a later
preview, under its period, and no longer counts in `unfiled`. Each has an
`advice`: `include`, `amend` or `reason_needed`, a `ground` saying why, and
`included`. A period filed elsewhere has no figures here, so tax it raises is
advised `amend` with the ground `no_figures`. To change what is taken, send
`late`, a list of up to 100 choices, one for a period, with `periodEnd`,
`include` and, where asked, a `reason` out of `lateReasons`; another reason
answers `refused` with `late-reason`. An item asking for a reason stays out
without one, and a choice for a period with no late items does nothing.

`boxes` is keyed by the box numbers of the GST return, `5` to `15`, and `toPay`
is box 15: below zero is a refund. `rounding` is box 15 less the tax of the
lines, which were each rounded on their own. `period` has the `start`, `end`
and `due` date of the return. `lines` are what is in the boxes: the `date` the
tax counts (the day it fell due, or the later day a bill's tax invoice was held), the tax `code`, `net`, `tax`, `gross`, and the bank line and
document it came from, where there is one. `warnings` carries the codes `negative-sales`
and `negative-purchases` when refunds are more than sales or purchases. Showing
a box 5 below zero as it stands, and measuring the late-item percentage on the
output tax of the return that was wrong, and claiming a bill's tax from the day
its tax invoice was held, are our readings and are still to be confirmed by
Inland Revenue.

It takes the tax of booked postings only; `unsettled` lists those that are not
booked and `uncodedLines` counts the bank lines up to the end of the period that
are not coded. A purchase with no supply information held is listed in
`unclaimed` and is in no box; for a bill, see
`open-items supply-info`. Tax of an earlier period that has no recorded
return is in no box either: `unfiled.count` counts its booked entries, those
with no tax too, and `unfiled.items` lists the first 100.

`GET /api/tax/account?date=<date>` (`tax.returns.read`) sets the account with
the role `tax`, as the ledger holds it at that date, against what these books
put there. A positive amount is owed to Inland Revenue, so a payment to it is
negative. `balance` is the NZD lines of the account, and is `opening` (the
opening balances), plus `dues` (the tax of the transactions), plus `rounding`
(of recorded returns), plus `coded` (what else our entries moved), plus the NZD
lines in `others`. `movements` lists the entries behind `coded`: payments to
Inland Revenue and refunds from it, and also any difference between the tax of
an entry and what it moved on the account. `others` lists the lines that are no
booked entry of these books, each with its ledger `key` and its own currency.
`returns` lists each filed return and accepted amendment with figures whose
period ended by the date: `toPay` is box 15, or for an amendment of a filed
return the change of box 15, `settled` gives the date and entry of the first
movement after the period with a bank line and exactly `toPay`, or is `null`
(always for nil), and `difference` is `toPay` less the tax of its items and its
booked rounding, zero unless the rounding is not booked. `pending` sets the
account with the role `tax_pending` against the tax of unpaid invoices and
bills, or is `null` without that role. A foreign invoice or bill paid at
another rate can leave a difference there. It refuses with `no_books` (status
409), `no_role` (400) or `too_large` (413: more than 100,000 lines on the
account up to the date, or the ledger took over 20 seconds to give them; an
earlier date has fewer). `unsettled` lists postings not booked.

## Sales and purchases in the browser interface

| Route | Takes and answers |
| --- | --- |
| `GET /api/sales/invoices`, `GET /api/purchases/bills` | The open ones: owing something, or with a payment that is not in the books. `before`: the `next` of the page before. Answers `documents`, newest document date first and up to 100 a page, each with `id`, `number`, `party`, `date`, `dueDate`, `sent` (another system sends it), `currency`, `decimals`, `total`, `paid`, `owing` and `notBooked`. |
| `GET /api/sales/invoices/{id}`, `GET /api/purchases/bills/{id}` | The same fields, paid ones included, and `payments`: `date`, `amount`, `from` (`bank` for a coded bank line, `sender` for the system that sent the invoice) and `booked`: `booked`, `pending`, `not_booked` or `reversed`. |
| `POST /api/purchases/drafts` | Makes a draft bill, which posts nothing. JSON `id`, a new UUID of the sender's, and any of `supplier`, `number`, `date`, `dueDate`, `currency`, `reference`, `note` and `lines`, up to 100, each with any of `description`, `account`, `amount` and `tax`, in minor units as strings, and `taxCode`. Answers the draft with its `revision`. Sent again unchanged it answers the same; 409 for an `id` that is taken otherwise or discarded. |
| `GET /api/purchases/drafts`, `GET /api/purchases/drafts/{id}` | The drafts not discarded, newest made first and up to 100 a page; `after`: the `next` of the page before. One draft by its `id`. |
| `POST /api/purchases/drafts/{id}` | The whole draft again, with the `revision` that was read. 409 when somebody changed it meanwhile. |
| `POST /api/purchases/drafts/{id}/discard` | An empty JSON object. The draft is kept, hidden and not changed again. 404 also on a repeat. |
| `POST`, `GET /api/purchases/drafts/{id}/files`, `POST .../files/{file}/remove` | The files on a draft, as on a bank line below. |

The sales routes need `sales.read` and the purchase routes `purchases.read`,
which the owner holds; without it the answer is 403. The `POST` routes of
draft bills need `purchases.drafts.write`, which the owner holds too. `owing` is `total` less
`paid`, below zero when more than the total was paid. A list refuses a `before`
that does not read as a `next` with `bad_request` (400); the `next` of one list
means nothing to the other. One request looks through at most
1,000 invoices or bills, paid ones too, so a page can hold fewer than 100, even
none, and still have a `next`: the list ends where `next` is `null`. An id that is no invoice, or no
bill, of the business answers `not_found` (404). `decimals` is `null` for a
currency these books do not know. `payments` come oldest first; a bank coding
the ledger refused is not among them.

Paid and owing mean what they mean in the report of what is owed, without a
date: a payment on its way to the ledger counts as paid, one that is not booked
or was reversed does not.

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

`serve` needs the ledger settings and `ledger.read` for them. Without them it
answers 503 `reports_not_set_up`, and 503 `unavailable` when the ledger takes too
long.

| Route | Takes |
|---|---|
| `GET /api/reports/trial-balance` | `date`. |
| `GET /api/reports/account-lines` | `code`, `from`, `to` (under ten years apart); `page`, the `next` of the answer before. A line of a coded bank line has its `contact` (the name as booked) and `note`, otherwise `null`. |
| `GET /api/reports/profit-and-loss` | `from`, `to` (under ten years apart); `compare=true` or `false` for the same range a year earlier (an end on the last day of a month stays the last day; a start keeps its day, 29 February becoming the 28th); `byMonth=true` for month columns. |
| `GET /api/reports/balance-sheet` | `date`; `compare=true` or `false` for the previous balance date. |
| `GET /api/reports/owed` | `date`: what is owed to and by the business, by age. |
| `GET /api/reports/lines` | Nothing: the report lines of the country and the line of each account. |
| `POST /api/reports/lines` | JSON `code` and `line`, both given; `line: null` goes back to the line by default. Answers `changed`, `false` when it was so already, so it can be repeated. |
| `GET .../export` of the reports above | The same, without `page`; answers CSV. Account lines over 10,000 are refused: ask for a shorter period. |
| `GET /api/reports/general-ledger/export?from=…&to=…` | CSV of every line in the range of every account of the chart, by date and entry, with the columns `date`, `code`, `name`, `description`, `contact` (the coding's contact and the parties of documents), `document`, `debit`, `credit`, `currency`, `home amount` (empty for a line in a foreign currency), `entry id`, `note` (the same on every row) and `line note` (the coding's note). It has no opening balances: the trial balance of the day before has those. Over 10,000 lines are refused as `too_large`: ask for a shorter period. The accounts are read separately, not at one moment; the note column says so. |

A CSV with nothing to list but something to say has one row with only its `note`.

In JSON, amounts are in minor units; `decimals` beside them says how many places
the currency has, or `null` for one this release does not know. A CSV writes them
with those places, and says `minor units` in the cell when it does not know them.

Postings up to the date that are not booked in the ledger are counted, and the
first 100 listed (the note in a CSV tells the refused from the waiting); in the lines of an account these are all of them, not only that
account's. A refused posting is left out once it has been sent again. A ledger account that is not in the chart is shown, not
dropped. A trial balance with more rows than the ledger answers in one call is
read account by account: it says `oneMoment: false`, leaves out the ledger
accounts that are not in the chart and answers `balanced: null`, as it cannot
tell. A currency other than the home currency is not converted.

Each line of an account carries `description` and `bankLineId`, the text and id
of the bank line it or the entry it reverses was coded from, and `documents`,
what that line paid: id, kind, number and party. They are read from accounting's
own database and are never sent to the ledger. `balanceBefore` and
`balanceAtEnd` are the account's balance before `from` and at the end of `to`,
one per currency, none meaning nothing. They come with the first page only: they
are null on a page asked with `page`, and when the ledger cannot sum the account
within five seconds. `changedWhileReading: true` says something was booked before the range
while they were read: ask again. They are read apart from the lines, so an entry
booked meanwhile with a date in the range can be in one and not the other. The CSV of the lines has a last column
`description`, the bank text and each document paid, and no balances.

The profit and loss is the ledger's balance at the end of the range less the
balance the day before it. Income and expense are both given as positive figures,
and a profit is what is left of income after expense, a loss being negative. With
a comparison, `earlier` is the figure a year earlier and `change` is `amount`
less `earlier`. Each income and expense
account is shown on a report line, taken from its type, role or bank account
until another is chosen;
`GET /api/reports/lines` gives the keys and the type each fits. `grossProfit` is
the `sales` section less `direct_costs`, `netProfit` is that plus `other_income`
less `expenses`, and `netProfitAfterTax` is that less `income_tax`. A currency
other than the home currency is listed and left out of the totals, with
`yearEarlier: true` where it is of the earlier range.
`oneMoment: false` says the balances were read account by account.

With `byMonth=true`, `months` lists the calendar months of the range as `from`
and `to`, the first and last cut to it, and every figure carries `months`, one
amount for each in the same order, adding up to its `amount`. Without it `months`
is empty and no figure carries any. A range that touches more than twelve calendar
months is refused as `too_many_months`. Where the books are too large for the
ledger to give their trial balance whole, a range of two months or more is refused
as `too_large_for_months`: ask without `byMonth`. The month ends are read one after
another, so an entry booked meanwhile can show in a later month than its date;
`changedWhileReading` does not cover that. The year earlier has no month columns.
The CSV ends in one column per month.

`changedWhileReading: true` says something was booked before the range while it
was read: ask again. `final: true` says the period to the end is locked.
`comparedWith: null` says there is no comparison, because none was asked for or
the books cannot give the earlier range.

With both `from` and `to` left out, the profit and loss is of the current
financial year up to today in the books' time zone, and `from` and `to` in the
answer say which dates that was. It starts no earlier than the opening date,
unless the opening balances carry income or expense: then it starts with the
financial year, which takes them in. Without a balance date it is refused as
`no_balance_date`.

Refused by name: `before_opening`, a range that ends before the opening date;
`opening_split`, a range that would split opening balances carrying income or
expense, so start at the start of that financial year or after the opening date;
`no_balance_date`, the same without a balance date to say when the year starts;
`too_many_months`, month columns over more than twelve calendar months;
`too_large_for_months`, month columns of books too large to read whole.
These names are the `code` in the `details` of the error. Choosing a line is
refused as `report_line` when it does not fit the account's type, `no_account`
when no account has the code, and `no_books` before set-up.

The balance sheet is the ledger's balances at the date, in `assets`,
`liabilities` and `equity`, each account on its report line. An overdrawn bank
account, a tax balance or an owners' current account that has turned is shown on
the other side. To equity are added `retained_earnings`, income less expense
before the financial year of the date, and `year_earnings`, that of the year to
the date; without a balance date to say when the year starts, one line `earnings`.
`difference` is assets less liabilities less equity: it is zero unless the books
are wrong or an account of the ledger is not in the chart, and is never made up.
`comparedWith` is the balance date before the year of the date, or `null` without
a comparison, and `earlier` the figures at it; `yearEarlier: true` marks an unconverted balance of that date.
`changedWhileReading`, `final` and `before_opening` are as above.

Both reports, and their CSV, also take whole financial years from the
[imported](#earlier-years) trial balances. The balance sheet does so at the end of
an imported year, the profit and loss for a range that is exactly one, both as
the figures asked for and as the comparison. A year on file comes from the file;
amounts the books also hold for it are never added, and withdrawing the import
shows them. `imported` is present when a file was used: `amount` and `earlier`
say which figures came from one, and `notAdded` that the books also hold amounts
for it. Figures from a file are never `final`: an import can be withdrawn. A
year from a file with nothing before it, on file or in the books, is answered
without a comparison. Nothing yet proves an imported year against the books. An
imported year has no month columns (`no_months_in_imported_year`), and a balance
sheet at one
shows the year's income and expense as `year_earnings`, with whatever the old
system held in retained earnings on its own account.

What is owed lists under `receivable` and `payable`, by contact, each invoice and
bill dated up to `date` with something still owing then, or with a payment that is
not in the books (below): its `total`, `paid` and `owing`. A payment counts from the date it was paid, not the day it was typed,
and no longer from the date of its reversal. A payment still waiting for the
ledger counts. One whose posting the ledger refused or found in conflict is not
in the books and does not count: `notBooked`, on the document and in `totals`,
says how much that is. A refused coding of a bank line releases the line, so it is
not counted at all. `age` counts from the due date, else
the document date: `notDue`, `to30`, `to60`, `to90` or `over90` days past it.
A due date is the one that came with the last delivery of the invoice that was
accepted or unchanged, a held one only once it is released, else the one the
open-items file gave. It is taken as it stands now, also for an earlier `date`. A
document with neither ages from its own date, and on credit terms shows as days
past before it is due.
`totals` sums them per currency; no home currency total is converted.
`control` sets the balance of the control account at the date, `ledger`, against
the sum of the documents, `documents`; `difference` is the first less the second
and is never hidden. It can be a journal to the control account, a payment made
before its invoice, an opening balance with no items typed for it, or a posting
that is not booked in the ledger. Dates before the opening date are refused as
`before_opening`, and more than 10,000 open documents as `too_large`. The CSV
has a row per document with its amount under its age and, in `paid not booked`,
what `notBooked` gives, then the totals, control balance and difference of each
side.

## Users

A user belongs to one tenant, whose books must be set up. `--provider` is the
short name of the sign-in provider the user will use, such as `google`. The code
`users add` prints links the user's account at that provider to the user, at
the first sign-in that carries it. A code works once, a user has
one at a time, and only its hash is stored, so a lost code is replaced with
`users code`; do the same when `users add` ran but you did not see its output,
with the user id from `users list`, which prints the id, the state, the
provider, the email the provider gave or `-`, and the name. A code lasts `ACCOUNTING_LINK_CODE_MINUTES`, 30 unless set, at most
1440. Give it to the user by a way only they can read.

## Export everything

```sh
docker run --rm <settings> -v <folder>:/export accounting books export --tenant <tenant> --out /export/books.zip
```

`books export` writes a zip of CSV files of
every table the business owns, and `manifest.json`, which gives the `format` of
the archive (1), when it `began`, under `tables` each table's number of `rows`
and its `files` with their `name`, `sha256` and `bytes`, and under `leftOut` the
tables not exported: sessions, sign-in codes, authenticators and assistant tokens. A table's file is named by its own
hash, and one table can have several, each with the heading row, to be read in
the order listed. `format` is the version of this layout of files and manifest,
not of the tables: a new key in the manifest or a new folder does not change it,
and a reader passes over those it does not know. Columns are those of the database, may change from one version
of accounting to the next, and are to be read by their headings. Each file the
books keep is in `files/`, unchanged, named by its SHA-256 and its type, and
listed under `files`; the table `files` gives its name, and `file_links` what it
is joined to.

The CSV is UTF-8 without a byte order mark, with CRLF after every row; a value
with a comma, a double quote or a line break is in double quotes, with its own
doubled. It carries no types, so a code such as `0600` looks like a number and is to
be read as text. Values are written as PostgreSQL writes them as text: money in minor units, a
time with its offset, such as `2027-03-31 13:00:00+00`, true and false as `t` and `f`, a kept file as
`\x` and then its bytes in hexadecimal, an absent value as an empty cell. Text that starts with `=`, `+`, `-`, `@`, a tab or a carriage
return has a `'` added before it, so that a spreadsheet does not read it as a
formula. Numbers, such as `-5`, are written as they are. A text that itself
started with `'` is written unchanged, so the two cannot be told apart.

Every table is read from one snapshot of the database, so the export is of one
moment, just after it `began`. It fails past 4 GiB or with more than 65,533 files of
rows (about 13 million rows). Each export is noted in the events as `exported`,
by the name in `--by`, when it starts, whether or not it finishes; the note is in
the file too.

Until it ends, the database cannot clear away rows changed since it started, and
an upgrade that changes a table fails and has to be run again. Do not run the two
together.

The journal is kept by the ledger, so the command needs the [ledger and core settings](#settings) that posting
needs, and the grant of `ledger.read`. It reads the journal just before the database, a page at a time, and checks that the
balances of the ledger did not change meanwhile. If they did three times running, if an entry was booked before
the database was read, or if the ledger does not answer, the command fails and leaves no file. `--without-ledger` writes the export without the journal and the trial
balances, for when the ledger is gone. The manifest says under `ledger` whether they are `included`, and how many
`postingsNotBooked` there are: bookings the books do not show as booked. The journal is what
the ledger holds, so one of them is in it only if the ledger took it and the books have not heard yet.

The command creates the file itself, readable by its owner alone, refuses to
overwrite one, and removes it if the export fails or is stopped with `SIGINT` or
`SIGTERM`. A killed process, or a second signal, can leave a part of a file, which does
not open: delete it before running the command again. The
folder must be writable by the image's user, uid 1000, and no one else should be
able to read it. There is no download in the browser interface, so that a stolen
session cannot take everything at once; the CSV of single reports stays there.

The file holds everything: contacts, bank account numbers and transactions, and
users' names and emails. It is not encrypted. Move it off the server only over an
encrypted connection, keep it where the books' owner alone can read it, encrypted,
and remove the copies no longer needed.

### Readable files

The folder `plain/` of the zip holds the same books for a person or another
system: accounts by their code, names in place of ids, amounts with their
decimals. An amount in a currency this release does not know is in minor units,
and its `currency` says so. A file of more than 5,000 rows goes on in
`-part-2`, `-part-3` and so on. A return with figures has a file of its own,
holding what its download holds. A change of it has `-version-2` and so on in
the name, accepted or not: see its status. It is the whole return again, except
for a period filed elsewhere, where it is the change only and says `change only`.
`plain/0-read-me.txt` says what every column holds,
and `manifest.json` lists each under `plain` with its `name`, `rows`, `sha256`
and `bytes`. Nothing reads the zip back in.

The journal is in `plain/7-journal.csv`, every entry of the ledger by date. `plain/8-trial-balances.csv` holds
the balances at the end of each financial year and on the day of the export, added up from that journal; an
entry dated after that day is in the journal only.

| File | Columns |
|---|---|
| `plain/1-accounts.csv` | `code,name,type,used for` |
| `plain/2-contacts.csv` | `name,email,country,address,tax number` |
| `plain/3-unpaid-invoices-and-bills.csv` | `kind,number,contact,date,due date,currency,total,paid,still owed,payments not in the books` |
| `plain/4-bank-transactions.csv` | `account code,account name,date,description,currency,amount,left out because` |
| `plain/5-gst-returns.csv` | `period start,period end,version,status,filed on,requested on,decided on,reference,note` |
| `plain/6-gst-return-<period end>.csv` | `row,box,value,period start,period end,late reason,date,code,net,tax,gross,currency,document kind,number,party,description,entry id,document id,bank line id` |
| `plain/7-journal.csv` | `date,entry,account code,account name,description,contact,document,currency,debit,credit` |
| `plain/8-trial-balances.csv` | `date,account code,account name,currency,debit,credit` |

For example, `plain/3-unpaid-invoices-and-bills.csv` with invented figures:

```csv
kind,number,contact,date,due date,currency,total,paid,still owed,payments not in the books
invoice,INV-7,Example Customer,2027-03-12,2027-04-20,NZD,1150.00,400.00,750.00,0.00
```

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
uses these yet. `serve` reads the rate settings below and does not start on one it
cannot read.

## Earlier years

```sh
accounting history import --tenant <tenant> --kind tb --year-end 2025-03-31 --mapping "$(cat mapping.json)" < balances.csv
accounting history import --tenant <tenant> --kind tb --year-end 2025-03-31 --mapping "$(cat mapping.json)" --commit < balances.csv
accounting history list --tenant <tenant>
accounting history withdraw --tenant <tenant> --import <id> --reason 'wrong file'
```

Years from before the books are kept beside them: nothing is sent to the ledger.
`--kind` is `tb`, the trial balance at a balance date, or `gl`, the general
ledger of one year. `--year-end` is a balance date of the books, on or before
the opening date, or before the first entry of books that have no opening
balances. Give the balance date of the old years with
`books balance-date` first if it differed.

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
A `gl` mapping also has `"date": { "column": "Date", "format": "DD/MM/YYYY" }`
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

```sh
accounting books balance-date --tenant <tenant>
accounting books balance-date --tenant <tenant> --from 2026-04-01 --month 6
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

## Tax registration and account roles

```sh
accounting tax set --tenant <tenant> --from 2026-04-01 --basis payments --filing-months 2 --cycle-end 3
accounting tax show --tenant <tenant>
accounting accounts role --tenant <tenant> --code 820 --role tax
```

`tax set` registers the books for GST from the date in `--from`, and later
changes the setting from a date. `--filing-months` is 1, 2 or 6. `--cycle-end`
is a month, 1 to 12, in which a taxable period ends. It has to fit the month of
the balance date of the books. A setting is never changed or removed, and a new
one starts after the latest. A change of the filing frequency starts where a
period ends and a period starts. The invoice and hybrid bases, a change of
basis and cancelling a registration are not built yet and are refused.

`tax show` lists the settings, the period that holds today with its due date,
and the tax codes.

`accounts role` says which account of the chart serves a purpose, so an imported
chart keeps its own accounts and their opening balances. `tax` and
`tax_pending` take a liability or asset account, `tax_rounding` an expense or
income account, `receivable` an asset account, `payable` a liability account and
`sales`, where the sales of invoices another system sends are booked, an income
account. For money in other currencies, `fx_clearing` takes an asset or liability
account and `fx_result`, where exchange gains and losses are booked, an expense
or income account. `fx_clearing` is given only to an account without postings. A
bank account takes no role. An account has
one role at most. A role has one account, except `gateway_clearing`, which any
number of asset accounts may hold. A role moves to another account only while
the one holding it has no postings.

## Payroll accounts

A payroll system sends the totals of a pay run by role, and each role is booked
to an account that the tenant's owner or the operator sets:

```sh
accounting payroll-accounts set --tenant <tenant> --role wages --code 477
accounting payroll-accounts list --tenant <tenant>
```

The roles are `wages`, `employer_retirement`, `tax_payable`,
`employer_contribution_tax_payable`, `retirement_payable`,
`student_loan_payable`, `child_support_payable`, `other_deductions_payable` and
`net_pay_payable`. Several roles may share an account. `wages` and
`employer_retirement` take an expense account, `other_deductions_payable` a
liability, asset or income account, and every other role a liability account.
It cannot be a bank account or an account with a role of its own, and it takes
neither afterwards.
Setting a role again counts from then on; a role cannot be unset.

`listen` takes the runs under the scope `accounting.payroll`
([contract](../../proto/magntre/payroll/v1/payroll.proto),
[why](../adr/0013-the-payroll-journal.md)). A run is saved as sent and never
edited. It is queued for the ledger once every role of it has an account, when it
is sent or sent again. Until then it answers `HELD` with `UNMAPPED_ROLE`, or
`BEFORE_OPENING` when the opening balances set since hold it. A queued run waits
for `outbox run` or `outbox deliver`; one the ledger refuses as locked answers
`REFUSED` with `PERIOD_LOCKED`. A request refused with an error saves
nothing, and says why in `magntre-refusal`. A run sent with `replaces` takes
the place of another: what that one booked is reversed first, on its own date,
and the new entry follows, so the books can show the reversal alone for a while.
A run with no lines only reverses, and is `BOOKED` once the reversal is, or at
once when there was nothing to reverse.
A correction of a run whose day has been locked since is booked on the first open
day instead, and the `BOOKED` answer gives the dates used. A run's day is the one
it was booked on, or its `pay_date` while it is not booked. A correction with a
locked `pay_date`, of a run whose day is open, answers `REFUSED` with `PERIOD_LOCKED` and nothing is
reversed: the outbox reads the locked day from the ledger before it sends a
reversal, and passes over one whose locked day it cannot read. The run it named still stands, and a new id can replace it. A replaced
posting that was not sent yet is not sent, and its run answers `REFUSED` with the
reason `REPLACED` once the replacement is booked. While
one that was sent is not answered, the replacement answers `SAVED` with nothing
queued: once the outbox has the answer, the payroll system's next send queues
it. A run is not reversed by
hand, so set the opening balances before runs are sent: they are refused,
`pay_run_date`, at a date on or after the pay day of a run that is queued or
booked.

`accounting pay-runs list --tenant <tenant>` lists the runs that are held or not
booked yet, by pay date: the id, the pay date, `HELD` or `SAVED`, and why a held
one is held. A held run is queued when the payroll system sends it again, after
`payroll-accounts set` for one held with `UNMAPPED_ROLE`, and a queued one waits
for the outbox. A run held with `BEFORE_OPENING` is dated on or before the
opening balances and is not booked. `SAVED` with `NOT_POSTED` and the ledger's reason, or with
`CONFLICTED`, will not be booked by waiting. A refused run is not listed: its
answer is final.

## A bank feed

A bank feed is a separate program that sends a bank account's lines
([contract](../../proto/magntre/bank/v1/bank.proto),
[why](../adr/0006-bank-feed-lines.md)). Bind it before its first call:
`bank feed --account 100 --sub <its caller name at the core>` prints the bank
account id that the feed is configured with. One account takes one feed: to change
it, unbind first.
`--unbind` stops it and forgets the time of its last pull, its balance and its
pending lines.

`listen` serves the feeds. An answer counts the lines sent: `added`, `known`,
`changed`, `before_start` and `held`, a line kept aside because a file, an earlier
feed or a coded line now gone may be it. A `changed` line keeps the new amount,
date or description beside the old ones. `gone` counts the lines this call marked
gone: sent by this feed before, dated inside the request's range, and not in it.
They are not removed, and the mark is cleared when the bank sends them again, which
counts them as `known` or `changed`. It registers the target `accounting` at the core, with
the scopes `accounting.bank_lines`, `accounting.invoices` and `accounting.payroll`, so the core's configuration names that target
and lets this plugin register it, and grants each feed the scope for its tenant.
Whoever can reach the port can use up its 16 connections and make the listener
hold up to 256 MiB, before any token is checked, so it must not be reachable from
untrusted hosts.

A refused request says why in the `magntre-refusal` trailer:

| Status | Reason |
|---|---|
| `INVALID_ARGUMENT` | `BAD_REQUEST`, `TOO_MANY_LINES`, `BAD_LINE`, `SAME_ID_TWICE`, `TOO_MANY_PENDING`, `BAD_PENDING_LINE`, `BAD_BALANCE` |
| `NOT_FOUND` | `UNKNOWN_ACCOUNT` |
| `FAILED_PRECONDITION` | `NOT_BOUND`, `CURRENCY_MISMATCH`, `STALE_PULL`, `CLOCK_AHEAD` |

A refusal of one line also has `magntre-line`, counted from 0, and
`magntre-field`. A feed with more than 1,000 lines sends them as shorter ranges
of dates. A day of more than 1,000 lines cannot be sent: each part of it would
mark the others gone. The same request is refused again until the feed or the books
change: a `STALE_PULL` needs a newer pull, and a `CLOCK_AHEAD` a corrected
clock. `BAD_PENDING_LINE` counts `magntre-line` in `pending.lines`, and
`CURRENCY_MISMATCH` in `lines` or `pending.lines`; a refused balance has `magntre-field` and no `magntre-line`. A
request holds at most 500 pending lines, whose amounts may be zero. One without `pending` leaves the last
set, and an empty one clears it. A balance older than the one kept is ignored,
and the call still succeeds. Each call is logged with the tenant, the feed's name
and the counts or the reason.

| Variable for `listen` | Meaning |
|---|---|
| `ACCOUNTING_LISTEN` | Address and port, such as `0.0.0.0:8443`. |
| `ACCOUNTING_LISTEN_CERT`, `ACCOUNTING_LISTEN_KEY` | The listener's certificate and key. |
| `ACCOUNTING_LISTEN_CALLER_CA` | The authority of a caller's certificate, where one is presented. |
| `ACCOUNTING_CORE_ADDRESS`, `ACCOUNTING_CORE_CA`, `ACCOUNTING_CORE_SECRET_FILE` | The core, as for the commands that call the ledger. |
| `ACCOUNTING_CORE_ISSUER` | The `issuer` of the core's configuration. |

In `bank lines`, a line marked `[gone at the bank]` is no longer sent by the
feed. It is not coded, and if it was coded before, it stays so until `bank undo`.
A coded line marked `[changed at the bank]` has another amount or date than the
one that was coded: undo it and code it again.

A line marked `[held]` may be one already stored. Say which it is:

- `bank same --line <held> --as <stored>`: the stored line has the same
  amount and is a file's line or a coded line marked gone, dated at most 3 days
  apart, or an earlier feed's line of the same date. The stored line stays, with
  its coding, takes the feed's ids, date and description, and the held line is
  removed. This is not undone.
- `bank different --line <held>`: the line counts and can be coded.

After the lines, `bank lines` shows the pending lines the feed last sent, the sum
of the held ones, the balance at the bank and when the feed last pulled, marked
when that is over two days ago. Pending lines and the balance count in nothing.

An upload with a line that a feed sends too is not removed: exclude its lines
instead. Lines a feed sent cannot be removed as an upload, only excluded one by
one.

## A billing system

`listen` also serves the [invoice contract](../../proto/magntre/invoices/v1/invoices.proto)
under the scope `accounting.invoices`
([why](../adr/0009-invoices-from-a-billing-system.md)). `UpsertContact` stores one
contact per tenant and source id. A refused contact names the field in
`magntre-field`, and no contact is logged.

`ReceiveInvoice` books an invoice and its payments, or holds the delivery and says
why. Before the billing system is pointed here, set up the books and the tax
settings, give accounts the roles `receivable`, `sales` (an income account),
`tax` and `tax_pending`, and map each gateway. A missing role
fails the call, and the sender tries again. The postings wait for `outbox run`
or `outbox deliver`; one that the ledger refuses cannot yet be sent again.

With opening balances booked, an invoice billed on or before the opening date is
not booked again. One paid in full by that date is only kept. One open then must be
among the [open items](#open-invoices-and-bills) under the same number and currency,
with an open amount that
is its total less what was paid by that date, and with no bank line paying it: its
later payments are booked against that entry. Otherwise it is held.

The lines recorded for a booked invoice keep their descriptions, and the export
of everything carries them. A line of no amount is not recorded. An invoice
matched to an open item has that item's lines, which have no description.

A held delivery posts nothing, and sending it again unchanged leaves it held:

```sh
accounting held list --tenant <tenant>
accounting held release --tenant <tenant> --invoice <id> --content <content> --note "gateway mapped" [--by <name>]
accounting held dismiss --tenant <tenant> --invoice <id> --content <content> --note "a test invoice" [--by <name>]
```

`content`, as listed, names the delivery you looked at. When a different one is held
by then, nothing is done: list again.

Release it once the cause is fixed, for example a gateway that was not mapped: the
kept delivery is taken in again, and stays held if the cause remains. Dismiss one
whose content must never be booked: the sender is still answered that it is held, also
when it sends the same content again. A different delivery of the invoice is
judged on its own. `total` is an amount in the invoice's currency, and empty when
it cannot be read. A release is not taken when a newer delivery of the invoice has
arrived: dismiss the held one. The reason codes are those of the
[invoice contract](../adr/0009-invoices-from-a-billing-system.md).

The browser API offers the same three:

- `GET /api/invoices/held` gives 100 invoices and `next`, which is passed as `after`
  for the following ones.
- `POST /api/invoices/held/release` with
  `{ "invoice": <id>, "content": <content>, "note": <text> }` answers `released`, `held` with the reason that remains, or `stale` for that newer delivery.
- `POST /api/invoices/held/dismiss` with the same body answers `dismissed`.

A release or dismiss of an invoice with nothing held, also one sent a second time,
answers 409 `conflict` with the detail `not_held`, and with `held_changed` when a
different delivery is held than the one named. A note is 1 to 500 characters on one
line.

A payment a billing system reports will go to a clearing account, never
straight to a bank account: the bank line that pays it out is coded to the same
account. `gateways` says which account that is for each gateway code and
currency:

```sh
accounting accounts role --tenant <tenant> --code 610 --role gateway_clearing
accounting gateways set --tenant <tenant> --gateway <code> --currency NZD --code 610
accounting gateways list --tenant <tenant> [--history]
```

The gateway code is the one the billing system sends. Setting it again moves
later payments to the other account. No setting is changed or removed:
`--history` lists each with its time and who set it, the latest first.

## Delivery to the ledger

An entry is saved here first and then sent ([why](../adr/0002-posting-to-the-ledger.md)). Its state is one of:

| State | Meaning |
|---|---|
| `booked` | The ledger has it, under the entry id shown. |
| `pending` | The ledger has not answered, or refused this plugin. Fix the cause, then run `outbox deliver`. |
| `refused` | The ledger refused the entry, for example in a locked period. Once the cause is fixed, run the command again. `ALREADY_REVERSED` is permanent: the entry shown already reverses it. |
| `conflicted` | The ledger already has another entry under the same key, shown by its id. |

`outbox deliver` sends what is pending, oldest first, and stops at the first that
stays pending. `outbox run` does the same every five seconds, so `serve` can run
without the ledger settings and the plugin's secret: it only saves, and a second
process sends. While something stays pending it tries once a minute, after ten
minutes once every ten, and says why when the reason changes. It never gives up.
Sending twice books once. The browser interface's server answers
`GET /api/postings/waiting` with how many postings have waited over 10 minutes,
as `outbox check` counts them. `outbox verify` reports an entry that the
ledger no longer has or holds differently, as after restoring an older ledger
backup. It repairs nothing.

## Core and ledger

The tenant is the one you name. The core must grant this plugin these scopes of
the ledger for it: see the
[tenant decision](../adr/0001-tenant-isolation.md).

| Scope | Needed by |
|---|---|
| `ledger.ledgers` | `setup` |
| `ledger.accounts`, `ledger.post` | `opening-balances --book`, `outbox deliver`, `outbox run`, `serve` |
| `ledger.read` | `books export`, `outbox verify`, the reports of `serve`; `outbox deliver`, `outbox run` and `serve` to send the reversal of a pay run |

Each call to the ledger is logged on standard error with the command, the tenant,
the method and the status; `serve` logs it with its other lines, on standard output.

## Database

PostgreSQL 19. Create two login roles and a database owned by the first:

```sql
CREATE ROLE accounting_migrator LOGIN;
CREATE ROLE accounting_server LOGIN;
CREATE DATABASE accounting OWNER accounting_migrator;
```

The server role must have these names, no special attributes, no membership that
gives it any, and own nothing. `migrate` grants it what it needs.

## Settings

| Variable | Used by | Meaning |
|---|---|---|
| `ACCOUNTING_MIGRATOR_DATABASE` | `migrate` | `postgres://accounting_migrator@host:5432/accounting` |
| `ACCOUNTING_DATABASE` | every other command | `postgres://accounting_server@host:5432/accounting` |
| `ACCOUNTING_MIGRATOR_DATABASE_PASSWORD_FILE` | `migrate` | A file holding that role's password. |
| `ACCOUNTING_DATABASE_PASSWORD_FILE` | every other command | A file holding that role's password. |
| `ACCOUNTING_BANK_FILE_BYTES` | `bank import` | Largest statement file: 1048576 unless set. |
| `ACCOUNTING_RATE_MAX_CHANGE_PERCENT` | `rates`, `serve` | The largest move from the previous date a rate may make without `--confirm`: 10. |
| `ACCOUNTING_RATE_MAX_AGE_DAYS` | `rates list --date` | How many days back a date without a rate may look: 4. |
| `ACCOUNTING_RATE_RANGES` | `rates`, `serve` | Plausible home value of one unit, such as `USD:1-3,EUR:1.2-3`, replacing the usual range of each currency named. |
| `ACCOUNTING_CORE_ADDRESS` | commands that call the ledger, and `serve` | `host:port` of the core's token service. |
| `ACCOUNTING_CORE_CA` | commands that call the ledger, and `serve` | A PEM file with the authority of the core's certificate. |
| `ACCOUNTING_CORE_SECRET_FILE` | commands that call the ledger, and `serve` | A file holding this plugin's secret. |
| `ACCOUNTING_LEDGER_ADDRESS` | commands that call the ledger, and `serve` | `host:port` of the ledger. |
| `ACCOUNTING_LEDGER_CA` | commands that call the ledger, and `serve` | A PEM file with the authority of the ledger's certificate. |
| `NODE_EXTRA_CA_CERTS` | all | The authority of the database's certificate, if it is not a public one. |
| `ACCOUNTING_INSECURE_DATABASE_CONNECTION` | all | `1` sends everything unprotected. Every command warns. For a test database only. |

A connection string names a role, a server and a database, and holds no password
and no option: the connection is TLS 1.3 with the MLKEM1024 key exchange, which
the database server must offer, with the certificate and the host name verified.
Commands other than `migrate` refuse to start while
`ACCOUNTING_MIGRATOR_DATABASE` is set.

## Migrations and backups

`migrate` applies each new file in its own transaction and records its checksum.
It refuses a database that has a migration this release does not have or one
whose file has changed, a new file numbered before an applied one, a second
`migrate` running at the same time, and a superuser or a role that bypasses
row-level security.

Nothing that was sent to the ledger is removed from this database. Keep its
backups for as long as the ledger's go back.

Migrations only go forward. Back up the database before `migrate`; rolling a
release back means restoring that backup. Row-level security is forced on every
table, so take the backup and restore it as a superuser or a role with
`BYPASSRLS`, which neither of the two roles above has.
