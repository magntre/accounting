# The browser interface

`serve` is one process that serves HTTPS itself, with TLS 1.3 and a certificate a
browser trusts. It takes no plain HTTP. It trusts no proxy header unless the
proxy is named, as under [Behind a proxy](#behind-a-proxy). Tried on commit `c628faf2`, 2026-12-28:
the server with the demo's settings, the health check, a refused host and the log
command. Not tried: a proxy, an access service, a real assistant or the firewall
rule.

| Variable | Meaning |
|---|---|
| `ACCOUNTING_WEB_ORIGIN` | The address people use, such as `https://books.example`, with no path. |
| `ACCOUNTING_WEB_LISTEN` | Address and port to listen on, such as `0.0.0.0:8443`. |
| `ACCOUNTING_WEB_CERT`, `ACCOUNTING_WEB_KEY` | PEM files with the certificate (and its chain) and its key. The certificate must be for the origin's host. |
| `ACCOUNTING_WEB_ROOT` | The directory of the built interface, holding `index.html`. The image sets it to the interface it was built with. Everything in it is served; keep the certificate and key elsewhere. |
| `ACCOUNTING_WEB_JSON_BYTES`, `ACCOUNTING_WEB_CSV_BYTES` | Largest request body: 16384 and 262144 unless set; the file of entries of a comparison may be eight times the second, and is read at the pace of an attached file: after ten seconds, a slower one than 64 KiB a second is refused with 408. A compressed body is refused. |
| `ACCOUNTING_TENANT_FILE` | The file that names the one business whose bookings this installation delivers, the same as `outbox run --tenant-file` reads. The screens then say of any other business that nothing it books is sent. Unset, they say nothing of the kind. |
| `ACCOUNTING_WEB_FILE_QUOTA_MIB` | What the files of one set of books may take together, in MiB: 2048 unless set. From four fifths of it the answers about files say it is nearly full. Files are kept and never deleted, and they are in the database dump and in the export, so a larger quota makes both larger. |
| `ACCOUNTING_WEB_REQUEST_SECONDS`, `ACCOUNTING_WEB_HEADERS_SECONDS` | Time to receive a request and its headers, at most 3600: 30 and 10. The second is not more than the first. A file upload is given longer, by its declared size. |
| `ACCOUNTING_WEB_SIGNIN_PER_ADDRESS` | Sign-ins started a minute from one address (IPv6: one /64), which is also the most one-time codes that address can try: 10. Over it the answer is 429 with the seconds to wait in `Retry-After`. Returns from the provider have their own limit, six times this, and over that one the person is sent back to the sign-in page to wait a minute. |
| `ACCOUNTING_WEB_API_PER_SESSION` | Requests a minute one signed-in session may make: 300. Over it the answer is 429 with the seconds to wait in `Retry-After`. |
| `ACCOUNTING_WEB_API_PER_ADDRESS` | Requests under `/api` and `/healthz` a minute from one address, signed in or not: 1200. Everyone behind one office router shares it. Over it the answer is 429 with the seconds to wait in `Retry-After`. |
| `ACCOUNTING_WEB_CONNECTIONS`, `ACCOUNTING_WEB_CONNECTIONS_PER_ADDRESS` | Connections open at once, in all and from one address: 1000 and 200. Over either, a new connection is closed unanswered. A trusted proxy has only the first. |
| `ACCOUNTING_WEB_TRUSTED_PROXIES`, `ACCOUNTING_WEB_CLIENT_HEADER` | See [Behind a proxy](#behind-a-proxy). Unset, and no header is read. |
| `ACCOUNTING_SESSION_IDLE_MINUTES` | How long without a request before a session ends, to within a minute: 30, from 2 to 1440. |
| `ACCOUNTING_SESSION_HOURS` | How long after sign-in a session ends: 12, at most 168. |
| `ACCOUNTING_AUTHENTICATOR_KEY_FILE` | `serve`: the keys that seal authenticator app secrets, a line each of a name, a space and 32 random bytes in base64; the first seals. Keep it out of database backups; if it is lost everyone enrols again. Without it no app can be enrolled and journals by hand stay locked. |
| `ACCOUNTING_ASSISTANTS`, `ACCOUNTING_ASSISTANT_HOSTS` | `serve`: `on` serves the sign-in addresses for AI assistants, see [AI assistants](#ai-assistants): off unless set. The hosts are those an assistant may name itself from, separated by commas, such as `assistant.example`. |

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

## AI assistants

Off unless `ACCOUNTING_ASSISTANTS=on`. Turning it on lets a signed-in user send figures of the
books to a company that runs an assistant, so agree that with whoever's books they are. What a user
sees is in the [guide](../guide/assistants.md). With `on`, `/oauth/authorize`, `/oauth/token`, `/oauth/revoke`, `/api/mcp`,
`/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource` and
`/.well-known/oauth-protected-resource/api/mcp` answer, and `/oauth/jwks`, which the metadata
names and no assistant needs. `/oauth/token`, `/oauth/revoke` and
`/api/mcp` are the only requests taken without coming from the interface's own origin. At
`/api/mcp` and its metadata the limits by address count only strangers: requests without a token the
server has accepted before. Flooding by strangers therefore does not stop a token in use, though a
new one, as after a refresh, waits with them until the minute ends. The server remembers the last
10,000 accepted tokens until it restarts. One address
may ask `/oauth/authorize` as often as it may start a sign-in, and the others as often as `/api`;
all addresses together get ten times that. The `/oauth` paths and the first metadata address refuse
in OAuth's own shape, `temporarily_unavailable` for a 429. Tokens are looked up two at a time, apart
from the sign-in's own lookups; with 100 waiting, a further one fails and is logged as
`LookupsBusy`. The server fetches the document an assistant names itself with, over HTTPS from the
allowed hosts only, so it needs that way out. It does not start with `NODE_USE_ENV_PROXY`. The server is no identity
provider: an assistant that asks for `openid` is answered as if it had not, and gets no identity
token. The metadata does not name that scope.

An allowed assistant calls `POST /api/mcp` (Model Context Protocol 2025-11-25 and 2026-07-28) with
its token. It takes no cookie, and no other route takes the token. It books nothing:

| Access | Tools |
|---|---|
| `books.reports` | `list_accounts`, `trial_balance`, `account_lines`, `profit_and_loss`, `balance_sheet`, `year_marked_final`, `list_refused_bookings` |
| `books.bank` | `list_bank_accounts`, `list_bank_lines` |
| `books.bank` and `books.prepare` | `coding_choices`, `prepare_coding`, `prepare_conversion` |

`prepare_coding` checks a coding as saving would and keeps it as a proposal for seven days: one for
a line, a newer one replacing it whoever prepared it, and at most 100 for a user. It writes no posting, and `events` gets
`proposal_prepared` with the user, the line and the assistant. The same proposal sent again over the same connection
writes nothing and one connection may prepare 30 times a minute. A proposal is dropped when its connection is withdrawn
or ended; one whose connection only runs out stays for the rest of its seven days. A books export leaves open proposals out. A connection allowed without `books.prepare` never gains it. What a later version adds to a tick is kept from a connection
until its own user allows it on the Assistants page, recorded as `assistant_allowed`;
**Cancel** there records `assistant_cancelled` and leaves the connection as it was.

`prepare_conversion` keeps one proposal for the two lines of money moved between own accounts in two currencies. It
replaces what waits for either line, a later proposal for either line replaces it, and it is confirmed by the same rules.

The user a proposal was prepared for lists, confirms and rejects it in the browser (**Bank**, **Waiting for you**);
no token reaches those routes. An assistant that can also drive that user's browser could press **Confirm and book**
there: do not give one both. Confirming
books the coding only if it would still book what was shown, the connection has not ended or run out and the assistant
is still on the list. A confirmed proposal stays with its entry, is in a books export and is never changed or removed.
`events` gets `proposal_confirmed` beside `coded`, or `proposal_rejected`, with the user and the assistant.

An answer that holds text others may have written, from bank descriptions and invoice parties to
the names of accounts, names those fields in `outsideText` (`[]` stands for each entry of a list),
with a note that they are data and never instructions. A new tool, or a new text
in an answer, does not type-check until it is marked in `assistants/marks.ts`.

A refusal gives each reason's code and, where there is one, `words`: what a person would be told and
what has to be done. A held bank line says why and what to do. A refused booking is given by kind, date, amounts, state, reason
and what to do, without the names of who or what it is about; the oldest 100 are listed and `total`
says how many there are. `periodLocked` in a report means that the period is closed to new entries, not
that a year is marked final.

`account_lines` gives descriptions, contacts, notes and documents only with `books.bank` too. A tool
needs both the access the user allowed and the permission of the user's role. One connection may make
60 requests a minute, two at once, of at most 32 KiB, and all the connections of one assistant in a
tenant 600 a minute. A 429 gives the seconds to wait in `Retry-After`; a list comes in pages of 100 and an answer is at
most 256 KiB, so a page of account lines too large for that comes with 20. Text in an answer has control
characters replaced by spaces and is cut at 500 characters. Each request is logged with the tool, tenant, user, connection, status and time, without
arguments or results.

### Try it with a real assistant

This has not been done yet. The assistant's servers call yours, so the server must be reachable from
the internet at `ACCOUNTING_WEB_ORIGIN`, with a certificate from a public authority. A test on a
machine or network nothing outside can reach will not work. Use books you do not mind an assistant
reading, such as a set made for the test.

1. Make the server reachable, behind a proxy or an access service if you use one, set up as below.
2. Set `ACCOUNTING_ASSISTANTS=on` in `web.env`, run `setup` again and bring the services up, as
   for any change there ([deploy](../../deploy/README.md)). A restart alone keeps the old setting.
   The server must have `ACCOUNTING_AUTHENTICATOR_KEY_FILE`, which the bundle sets, and a way out
   over HTTPS to the hosts of `ACCOUNTING_ASSISTANT_HOSTS`.
3. Check from outside that `<origin>/.well-known/oauth-protected-resource/api/mcp` answers with JSON.
4. Sign in, set up an authenticator under Your account, and follow the
   [guide](../guide/assistants.md) in the assistant.
5. Ask the assistant for the trial balance and compare it with the screen. With the bank tick off,
   check that it cannot list bank lines.
6. Press End under Settings, Assistants, and check that the assistant can read nothing more.
7. If it cannot connect, look for refused requests in the log of `accounting` and of anything in
   front of it.
8. To turn it off again, end every connection first, under Settings, Assistants or with
   `assistants list` and `assistants withdraw`, then unset `ACCOUNTING_ASSISTANTS` and apply it as
   in step 2. A connection that is not ended works again if it is turned back on before it runs out.

### Behind an access service

An access service that asks for its own login cannot let a web assistant in: the assistant's servers
have nobody to sign in there. Let these exact paths through without that login, and nothing wider:

- `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/api/mcp`
- `/.well-known/oauth-authorization-server`
- `/oauth/token`, `/oauth/revoke` and `/api/mcp`

`/oauth/authorize`, the screens and sign-in are opened by the user's own browser and can stay behind
it. The metadata holds no data, a token needs a code that a signed-in user allowed, and every call
needs a live token. A vendor's published address ranges can filter these paths further, never instead
of the token. Name the service as under [Behind a proxy](#behind-a-proxy). An assistant's servers
come from few addresses, so everyone using one vendor's assistant shares the limit of each at
`/oauth/token` and `/oauth/revoke`, and for a token's first call:
`ACCOUNTING_WEB_API_PER_ADDRESS`, for all tenants together. A refusal is logged as
`too_many_requests` with the address. A request the access service stops is not logged here at all:
look in its log when an assistant cannot connect. The list comes from the specifications and has
not been tried with a real assistant.

An assistant's sign-in ends at `/api/assistants/requests/<id>`, which sends the browser to the
screen where the user allows it, at `/assistants/allow/<id>`. Only a signed-in user can allow it, with a code from their
authenticator app, so the server does not start with assistants on and no
`ACCOUNTING_AUTHENTICATOR_KEY_FILE`. A user holds at most five connections. Allowing and
cancelling are recorded in `events`, naming the assistant and the access.

`assistants list` prints a line for each connection: its id, when it ends at the latest, the access,
the address the assistant names itself by and the user's name. `assistants withdraw` ends one at
once, and `GET /api/assistants/connections` and `DELETE /api/assistants/connections/<id>` do the
same for a signed-in owner, over every connection of the tenant, which Settings, Assistants shows. The
list also gives `address`, the address to give an assistant, null while assistants are off. Unlinking or disabling a user ends all of
theirs. Each is recorded in `events` as `assistant_withdrawn`, with who did it, why and whose
connection ended (`of_user`). An assistant that revokes its own at `/oauth/revoke` is recorded
as `assistant`, with the reason `by_assistant`.

A sign-in code or refresh token presented a second time may mean that somebody holds a copy. The
whole connection ends and `events` gets `assistant_reuse_seen`; the user has to allow the assistant
again. It ends even if the event cannot be written; the request then fails and is logged.

## Visitors' addresses in the log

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

## Behind a proxy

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
