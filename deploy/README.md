# Installation bundle

One server running PostgreSQL, the core and the ledger in containers.
**It is not usable yet:** accounting itself joins in a later change, and there
are no backups, so do not put real books into it.

## What you need

A Linux server with Docker and the Compose plugin, and access to the internet
while the images are built.

## Setting up

As root, from a checkout of this repository:

```sh
./deploy/setup
```

It builds the core and the ledger from the two commits named at the top of `deploy/setup`, makes the
keys, certificates, secrets and configuration that are missing, migrates the
ledger's database and starts everything. It can be run again: it never
overwrites a key, a secret or a configuration file that exists.

The core's `config.json` holds each caller's secret only as its SHA-384 digest
in base64url without padding, which the core's `secret-digest` command prints.

| Variable | Meaning | Default |
|---|---|---|
| `MAGNTRE_HOME` | Where keys, secrets and configuration are kept. | `/etc/magntre` |
| `MAGNTRE_CA` | Where the three authorities are kept. | `ca/` in `MAGNTRE_HOME` |
| `MAGNTRE_PROJECT` | The Compose project name. | `magntre` |
| `CORE_CONTEXT`, `LEDGER_CONTEXT` | A checkout of that commit to build from, instead of fetching it. | |

Other Compose commands need the same two directories:

```sh
MAGNTRE_HOME=/etc/magntre MAGNTRE_CA=/etc/magntre/ca \
  docker compose -p magntre --env-file /etc/magntre/images.env -f deploy/compose.yaml logs
```

## The authorities

Three authorities sign the certificates: one for servers, one for callers and one
for the core. **After setting up, move `ca/` off the server** and keep it
somewhere safe. Without it `setup` keeps what exists and refuses to issue what is
missing. Server certificates last 397 days and the authorities three years.
Nothing warns before they expire yet.

To renew a server certificate, bring `ca/` back, move the certificate aside (for
example `ledger/server.pem` in `MAGNTRE_HOME`; the others are in `core/` and
`postgres/`), run `setup`, restart the containers with the Compose command above
and `restart` in place of `logs`, and move `ca/` away again. There is no
procedure yet for replacing an authority.

## What is reachable

No port is published, and the containers' network has no way out. The database
accepts only TLS 1.3 with the MLKEM1024 key exchange from another container, and
only the ledger's two roles. Its superuser is reached only from inside its
container:

```sh
MAGNTRE_HOME=/etc/magntre MAGNTRE_CA=/etc/magntre/ca \
  docker compose -p magntre --env-file /etc/magntre/images.env -f deploy/compose.yaml \
  exec -u postgres postgres psql
```

The database log leaves out statements that fail, error details and bound
values. A statement slower than half a second is logged with its text, including
any value written into it.
