# Installation bundle

One server running PostgreSQL, the core, the ledger and accounting in containers.
**It is not ready for real books:** there are no backups yet.

Tried on commit `c628faf2`, 2026-12-28, with invented figures: setting up, the
books commands, certificate renewal, resealing and `check`. Tried again on commit
`acf357ac`, 2026-12-29, as root in a container: setting up, the books commands,
the web server with a stand-in sign-in provider, resealing and `check`. Not tried
on a Linux server of its own, nor with a real sign-in provider.

For payroll without accounting there is [a bundle of its own](payroll-nz/README.md).

**One installation holds one business.** It delivers to the ledger only the
tenant named in `tenant` in `MAGNTRE_HOME`: what is booked for another tenant is
saved and never sent. [`check`](#checking-an-installation) names such a tenant.

## What you need

A Linux server with Docker Engine 25 or later and its Buildx and Compose plugins, git to get this
repository, and access to the internet while the images are built. In a trial on
8 processors with 8 GB of memory the first `setup` took 9 minutes, and its images
and build cache took 9 GB of disk.

## Setting up

As root, get this repository and run `setup` from it:

```sh
git clone https://github.com/magntre/accounting.git
cd accounting
./deploy/setup
```

Run the other commands on this page from that folder too.

It builds the core and the ledger from the two commits named at the top of
`deploy/setup` and accounting from the checkout, makes the keys, certificates,
secrets, roles, databases and configuration that are missing, migrates both
databases and starts everything. It can be run again, and is how an update is
applied: it never overwrites a key, a secret or `config.json`. To `pg_hba.conf`
it only adds the lines for accounting when they are missing. Each
run stops accounting and the ledger and recreates the core, so plan for a short
interruption.
Before an update, read [updating, and going back](../docs/operator/updating.md).

The core's `config.json` holds each caller's secret only as its SHA-384 digest
in base64url without padding, which the core's `secret-digest` command prints.

| Variable | Meaning | Default |
|---|---|---|
| `MAGNTRE_HOME` | Where keys, secrets and configuration are kept. | `/etc/magntre` |
| `MAGNTRE_CA` | Where the three authorities are kept. | `ca/` in `MAGNTRE_HOME` |
| `MAGNTRE_PROJECT` | The Compose project name, and the tag of the accounting image built for it. | `magntre` |
| `CORE_CONTEXT`, `LEDGER_CONTEXT` | A checkout of that commit to build from, instead of fetching it. | |

Other Compose commands need the same two directories:

```sh
MAGNTRE_HOME=/etc/magntre MAGNTRE_CA=/etc/magntre/ca \
  docker compose -p magntre --env-file /etc/magntre/images.env -f deploy/compose.yaml logs
```

## Books

`setup` writes the installation's tenant id to `tenant` in `MAGNTRE_HOME` and
grants accounting that tenant of the ledger. Create its books and run the other
[commands](../docs/operator/commands.md) in the `books` service:

```sh
export MAGNTRE_HOME=/etc/magntre MAGNTRE_CA=/etc/magntre/ca
books() {
  docker compose -p magntre --env-file "$MAGNTRE_HOME/images.env" -f deploy/compose.yaml \
    run --rm -T books "$@"
}
books setup --tenant "$(cat "$MAGNTRE_HOME/tenant")" --country NZ --currency NZD \
  --time-zone Pacific/Auckland
```

## The web server

People use it to sign in and keep the books. What it books is saved as pending,
and the `accounting-outbox` service sends it to the ledger within seconds. For
the reports the web server reads the ledger as the caller `accounting-web`, with
its own secret, `accounting/web.core.secret`, and the scope `ledger.read` alone.

`accounting/authenticator.secret` holds the key that seals the secrets of users'
authenticator apps. Keep it out of database backups, which would otherwise give
those secrets away, and keep a copy of it somewhere else. If it is lost, `setup`
makes a key under a new name and everyone enrols an app again, each with a
one-time code from the operator.

To change the key, add a line above the old one: a name of up to 32 small
letters, digits and `-`, a space and 32 new random bytes in base64, as
`printf 'k-%s %s\n' "$(openssl rand -hex 4)" "$(openssl rand -base64 32)"`
prints one. Then restart the web server so that it seals with the new key, and
reseal what the old one sealed:

```sh
docker compose -p magntre --env-file "$MAGNTRE_HOME/images.env" -f deploy/compose.yaml \
  restart accounting
docker compose -p magntre --env-file "$MAGNTRE_HOME/images.env" -f deploy/compose.yaml \
  run --rm -T \
  -e ACCOUNTING_AUTHENTICATOR_KEY_FILE=/pki/authenticator.secret \
  books users reseal --tenant "$(cat "$MAGNTRE_HOME/tenant")"
```

The run names the key it sealed under. If that is the old one, the new line is
below it: move it above and start again. Run it a second time, and once for
every other tenant whose users have an app. Only when each then prints `resealed
0`, delete the old line and restart the web server again. Keep the old line with
your copy of the key file while you keep a database backup made before the
change, which only that key opens. Copy the new key file elsewhere, as you did
the first one.

It is started once `web.env` exists in `MAGNTRE_HOME`. Make the folder `web`
there, put a certificate a browser trusts, for the name people will use, in
`web/server.pem` (with its chain) and its key in `web/server.key`, and write
`web.env`:

```
ACCOUNTING_WEB_ORIGIN=https://books.example
ACCOUNTING_SIGNIN_PROVIDERS=google
ACCOUNTING_SIGNIN_GOOGLE_ISSUER=https://accounts.google.com
ACCOUNTING_SIGNIN_GOOGLE_CLIENT_ID=<client id>
ACCOUNTING_SIGNIN_GOOGLE_CLIENT_SECRET_FILE=/web/google.secret
```

| Variable in `web.env` | Meaning | Default |
|---|---|---|
| `MAGNTRE_WEB_ADDRESS` | The address of this server the port is published on. | `127.0.0.1` |
| `MAGNTRE_WEB_PORT` | The published port. If not 443, the origin names it too. | `443` |

[Register the server at a sign-in provider](../docs/operator/sign-in-providers.md)
and put the client secret it gives in the file named, here `web/google.secret`
in `MAGNTRE_HOME`. The other [web settings](../docs/operator/browser-interface.md) go in
`web.env` too.

Then run `setup` again, also after changing `web.env`. After replacing a client
secret, restart `accounting`. Add each person with
`books users add --tenant <tenant> --provider google --name <name>`, with
`books` as under [Books](#books). It prints a
[code for their first sign-in](../docs/operator/sign-in-and-users.md).
A published port is not held back by most host firewall rules, so choose the
address with that in mind. Add `--env-file "$MAGNTRE_HOME/web.env"` to the
Compose commands above once it exists.

### Renewing the web server's certificate

The web server reads `web/server.pem` and `web/server.key` again every minute, so
a renewed certificate needs no restart. It runs as user 1000, which has to be
able to read both, and a renewal tool usually writes a key only root can read. Run
something like this as the tool's renewal hook, with the paths the tool writes:

```sh
install -o 1000 -g 1000 -m 400 <new key> /etc/magntre/web/server.key
install -o 1000 -g 1000 -m 444 <new certificate with its chain> /etc/magntre/web/server.pem
```

Replace the files, do not link to them: the container sees only the `web`
directory. A pair that cannot be used is logged by `accounting` and the old
certificate stays in use until it ends. [`check`](#checking-an-installation)
fails when the certificate being served is not the one in `web/server.pem`,
which it also does in the minute before a new one is taken up.

### Putting it on the internet

As set up, the web server answers only on the server itself. There are still no
backups, so books kept here can be lost.

- **Name.** Point the name in `ACCOUNTING_WEB_ORIGIN` at the server's public IPv4
  address. A request for another host is answered 421. The bundle's networks are
  IPv4 only, so over IPv6 every visitor would seem to be one, and would share the
  limits by address.
- **Certificate.** Use one for that name, [renewed by a
  hook](#renewing-the-web-servers-certificate). The bundle gets none itself and
  takes no plain HTTP: port 80 is free for a renewal tool that needs it, port 443
  is not.
- **Address.** In `web.env`, set `MAGNTRE_WEB_ADDRESS` to the server's address
  the visitors reach, which behind address translation is its private one, or to
  `0.0.0.0` for all of them, and run `setup` again.
- **Firewall.** Let in the web port only, besides what you manage the server
  with. A rule of the host's firewall may not apply to a published port: use a
  firewall in front of the server, or Docker's `DOCKER-USER` chain. The web
  server has to reach the sign-in provider over HTTPS.
- **A proxy in front** that hides visitors' addresses makes all of them share
  the limits by address, so one can keep the others from signing in. Before you
  add one, read what the [operator
  guide](../docs/operator/browser-interface.md#behind-a-proxy) says about proxies.
  It connects by TLS, accepts the certificate and sends the host of the origin
  unchanged.

Then run [`check`](#checking-an-installation), and open the origin from outside
your network.

## A bank feed

**The bank feed program cannot reach accounting yet**, so until it can, the way in
is [statement files](../docs/guide/bank-files.md). See
[how this shows](../docs/operator/bank-feed-and-billing.md#a-bank-feed).

The `accounting-feed` service takes the lines of a
[bank feed](../docs/operator/bank-feed-and-billing.md#a-bank-feed). Its port is not published: a
feed runs on this server and joins the network `magntre_back`, where it finds
`core:8443` and `accounting-feed:8443` and trusts `accounting/core-ca.pem` and
`accounting/server-ca.pem`. Give it a secret of its own, 32 random bytes as 43
base64url characters, add it to `callers` in `core/config.json` with the digest
that `magntre-core secret-digest < secret` prints, and recreate `core`:

```json
{
  "name": "my-feed",
  "secrets": ["<digest>"],
  "grants": [{ "target": "accounting", "tenants": ["<tenant>"], "scopes": ["accounting.bank_lines"] }]
}
```

## An installation made before this version

Run `setup` again. It makes what is missing, then stops and prints the callers and
the target to add to `callers` and `targets` in `core/config.json`, which it does
not edit. No secret that exists is changed. Add them, keeping the file's mode, and
run `setup` once more. An installation whose reports answered 503 lacks the caller
`accounting-web`. A target
without the scope `accounting.payroll` is printed again: replace it, and
recreate `core`.

## Checking an installation

```sh
./deploy/check
```

It names every certificate file (`.pem`) in `MAGNTRE_HOME` that has ended, ends
within 30 days or cannot be read, the web server's among them, a web server that
serves another certificate than `web/server.pem`, every service
that is not running, a failed check of accounting's database, a posting that
has waited over 10 minutes for the ledger and any other tenant that has books
in accounting's database. Where the web server is set up, it reads a trial balance
from the ledger with the web server's own settings, once the books exist. It does not
open `ca/`: the copies of the authorities' certificates that services trust tell
when those end. It changes nothing and exits with 1 when something needs
attention or could not be checked, so run it daily from a scheduler that tells
you when it does and limits how long it may take. It needs the same
`MAGNTRE_HOME` as `setup`, readable by group `root`.

## The authorities

Three authorities sign the certificates: one for servers, one for callers and one
for the core. **After setting up, move `ca/` off the server** and keep it
somewhere safe. Without it `setup` keeps what exists and refuses to issue what is
missing. Server certificates last 397 days and the authorities three years.
[`check`](#checking-an-installation) warns before they end.

To renew a server certificate, bring `ca/` back, move the certificate aside (for
example `ledger/server.pem` in `MAGNTRE_HOME`; the others are in `core/` and
`postgres/` and `accounting/`) under a name that does not end in `.pem`, so that `check` no longer
reads it, run `setup`, restart the containers with the Compose command above
and `restart` in place of `logs`, and move `ca/` away again. There is no
procedure yet for replacing an authority.

## What is reachable

Only the web server's port is published. The web server is given accounting's
database password and a secret at the core that can only read the ledger. It
holds no secret that can book in the ledger directly: that one is held by the
`books`, `accounting-outbox` and `accounting-feed` services only. A break-in
there can do what the web server can do with accounting's database: read the
books, change much of what accounting keeps, including who may sign in, and
queue bookings, which are then sent like any other. What the ledger has booked
is never edited or removed, only corrected by a new entry. The network of the database, the core
and the ledger has no way out; the web server is also on an ordinary network,
from which it can reach out. The database accepts only TLS 1.3 with the
MLKEM1024 key exchange from another container, and only the two roles each of the
ledger and accounting. Its superuser is reached only from inside its
container:

```sh
MAGNTRE_HOME=/etc/magntre MAGNTRE_CA=/etc/magntre/ca \
  docker compose -p magntre --env-file /etc/magntre/images.env -f deploy/compose.yaml \
  exec -u postgres postgres psql
```

The database log leaves out statements that fail, error details and bound
values. A statement slower than half a second is logged with its text, including
any value written into it.
