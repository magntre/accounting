# Payroll on its own

One server running PostgreSQL and New Zealand payroll in containers, for a
business that does not use accounting. Neither the core nor the ledger is needed,
and no journal is sent anywhere.
**It is not ready for real pay data:** there are no backups yet.

## Setting up

The server needs what [the accounting bundle](../README.md#what-you-need) needs.
As root, from a checkout of this repository:

```sh
./deploy/payroll-nz/setup
```

It builds payroll from the checkout, makes the keys, certificates, passwords,
roles and database that are missing, migrates the database and checks it. It can
be run again, and is how an update is applied. It never overwrites a key or a
password. Each run stops the web server while it migrates and checks, so plan
for a short interruption.

| Variable | Meaning | Default |
|---|---|---|
| `PAYROLL_HOME` | Where keys, passwords and settings are kept. | `/etc/magntre-payroll` |
| `PAYROLL_CA` | Where the database's authority is kept. Move it off the server after setting up. | `ca/` in `PAYROLL_HOME` |
| `PAYROLL_PROJECT` | The Compose project name, and the tag of the image built for it. | `magntre-payroll` |

## The employer

`payroll` runs one [operator command](../../apps/payroll-nz/README.md#operator-commands).
`setup` writes a tenant id to `tenant` in `PAYROLL_HOME`:

```sh
./deploy/payroll-nz/payroll setup --tenant "$(cat /etc/magntre-payroll/tenant)" \
  --time-zone Pacific/Auckland --name "Example Ltd"
```

The name is printed on payslips. To change it, run the command again with the new
one. A payslip keeps the name the employer had when its run was calculated;
calculate a run again to give it a new one.

## Export

This writes [everything about the employer](../../apps/payroll-nz/README.md#export)
to a new file in `/root/export`, readable only by the user the container runs as,
and by root:

```sh
install -d -m 700 -o 1000 -g 1000 /root/export
(
  here=$PWD/deploy/payroll-nz
  . "$here/installation.sh"
  compose run --rm -T -v /root/export:/export payroll export --by operator \
    --tenant "$(cat "$PAYROLL_HOME/tenant")" --out /export/payroll.zip
)
```

## Restore

This [loads an export](../../apps/payroll-nz/README.md#restore) into a new
installation of the same version, before `setup --tenant` has been run there.
**Stop the old installation before you make the export**: what it saves
afterwards is not in the file, and both may send a journal that was waiting.

```sh
(
  here=$PWD/deploy/payroll-nz
  . "$here/installation.sh"
  compose run --rm -T -v /root/export:/export payroll restore --by operator \
    --tenant "$(cat "$PAYROLL_HOME/tenant")" --in /export/payroll.zip
)
```

The export must be readable by the user the container runs as (1000).

## The web server

Put the certificate that browsers will see, and its key, in `web/server.pem` and
`web/server.key` in `PAYROLL_HOME`, with the sign-in provider's client secret in a
file ending `.secret` beside them. Then write `web.env` in `PAYROLL_HOME`, with
the [web server's settings](../../apps/payroll-nz/README.md#web-server):

```
PAYROLL_NZ_WEB_ORIGIN=https://pay.example
PAYROLL_NZ_SIGNIN_PROVIDERS=work
PAYROLL_NZ_SIGNIN_WORK_ISSUER=https://signin.example
PAYROLL_NZ_SIGNIN_WORK_CLIENT_ID=payroll
PAYROLL_NZ_SIGNIN_WORK_CLIENT_SECRET_FILE=/web/work.secret
```

Run `setup` again. It gives `web/` to the container's user and starts the server.
It listens on `127.0.0.1:443`; set `PAYROLL_WEB_ADDRESS` or `PAYROLL_WEB_PORT`
in `web.env` to change that. Add the first user, who links their account with the
one-time code this prints:

```sh
./deploy/payroll-nz/payroll users add --tenant "$(cat /etc/magntre-payroll/tenant)" \
  --by operator --provider work --name "Name" --role owner
```

## Certificates

The database's certificate lasts 397 days and its authority three years, and
payroll stops when the database's ends. This names every certificate that expires
within 30 days, the web server's included, and then exits with `1`. Run it daily
from a scheduler that tells you when it fails:

```sh
PAYROLL_HOME=/etc/magntre-payroll PAYROLL_CA=/etc/magntre-payroll/ca \
  docker compose -p magntre-payroll -f deploy/payroll-nz/compose.yaml run --rm -T expiry
```

To renew the database's certificate, bring the authority back to `PAYROLL_CA`,
remove `postgres/server.pem` from `PAYROLL_HOME`, run `setup` and restart
`postgres`.
