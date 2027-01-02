# Payroll on its own

One server running PostgreSQL and New Zealand payroll in containers, for a
business that does not use accounting. Neither the core nor the ledger is needed,
and no journal is sent anywhere unless you set payroll up
[beside accounting](#beside-accounting).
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

## Beside accounting

Payroll can send the totals of each approved pay run to an
[accounting installation](../README.md) on the same server. Each keeps its own
database server. The books must already exist, and the accounts that pay goes to
must be [chosen](../../docs/operator/tax-and-account-roles.md).

1. Give payroll the books' tenant. Before the first `setup` of payroll:

   ```sh
   install -d -m 755 /etc/magntre-payroll
   install -m 444 /etc/magntre/tenant /etc/magntre-payroll/tenant
   ```

   An installation that already has an employer under another id moves to the
   books' one with an [export](#export) and a [restore](#restore) into a new
   installation.

2. Copy the certificates of the authorities that payroll has to trust:

   ```sh
   install -d -m 755 /etc/magntre-payroll/journal
   install -m 444 /etc/magntre/accounting/core-ca.pem /etc/magntre-payroll/journal/accounting-core-ca.pem
   install -m 444 /etc/magntre/accounting/server-ca.pem /etc/magntre-payroll/journal/accounting-server-ca.pem
   ```

3. Run `./deploy/payroll-nz/setup`. It makes payroll's secret for the core in
   `journal/`, prints the caller to add, and starts the service `sender`.

4. Add the printed caller to `callers` in `core/config.json` of accounting's
   installation, keeping the file's mode, and recreate `core`:

   ```sh
   docker compose -p magntre --env-file /etc/magntre/images.env -f deploy/compose.yaml \
     up --detach --force-recreate core
   ```

   with `MAGNTRE_HOME` and `MAGNTRE_CA` set as for `deploy/setup`. The caller
   has one grant, for this tenant and the scope `accounting.payroll`. The secret
   is in a file only the sender reads; it goes to the core and nowhere else.

Set `PAYROLL_ACCOUNTING_NETWORK` if accounting's project is not named `magntre`.
If `setup` says that the database's certificate does not name
`payroll-postgres`, renew it as under [Certificates](#certificates).

The sender looks for runs to send every minute and keeps trying while accounting
or the core cannot be reached. It logs what each run was answered:

```sh
docker compose -p magntre-payroll -f deploy/payroll-nz/compose.yaml logs sender
```

with `PAYROLL_HOME` and `PAYROLL_CA` set. A run that accounting saved is booked in the ledger by
accounting's own delivery, and the sender then logs it as `BOOKED`. A run that is
`HELD` waits for an account to be chosen. A correction of a run dated in a closed
period is reversed on the first open day. A new run dated in a closed period, or
a correction dated there with nothing booked to reverse, stays `SAVED` until
somebody in accounting presses **Book it again** under **Refused bookings**,
which books it on the first open day.

**Back up both installations at the same time.** After restoring either one,
what was booked and what payroll shows can differ.

After accounting is restored, stop the sender, so that no new correction reaches
books that do not yet have the run it replaces. Then send the runs that were
booked since the backup again, with the date of the backup (an earlier date does
no harm):

```sh
docker compose -p magntre-payroll -f deploy/payroll-nz/compose.yaml stop sender
docker compose -p magntre-payroll -f deploy/payroll-nz/compose.yaml run --rm -T sender \
  journal again --tenant "$(cat /etc/magntre-payroll/tenant)" --since YYYY-MM-DD \
  | tee -a /root/journal-again.txt
```

with `PAYROLL_HOME` and `PAYROLL_CA` set, and `PAYROLL_ACCOUNTING_NETWORK` too
where accounting's project is not named `magntre`. Accounting books nothing for a run it
still has, and books one it lost. Run the command until every run that was
booked answers `BOOKED`: a correction is sent only once the run it replaces
does, and until then is listed as `NOT_SAVED REPLACED_NOT_BOOKED`. If the
command fails or stops partway, run it again: repeating it is safe. Pay runs
approved meanwhile wait until the sender is started. A run that was corrected
before it was booked may answer `REFUSED REPLACED`, which needs nothing.
Another `HELD` or `REFUSED` run is dealt with as described above. Payroll
records none of these answers, so keep that file.

A run that was booked and now waits under **Refused bookings** was sent after its
period was closed, and running the command again does not change that. The ledger
may still hold its entry, so do not book it there and do not enter it by hand:
restore accounting from the same backup again, which loses what was done there
since, and start over.

If the restore also lost a closing of the books, **do not close them before the
command**: accounting does not book a run dated in a closed period on its own
day. Close them again where the closing came in time: after the runs booked before
it answer `BOOKED`, and, if a correction was made after it, before the delivery
of that correction, so that its reversal gets the same date.

Then run `./deploy/payroll-nz/setup`, which starts the sender again.

After payroll is restored, go in this order, since wages may have been paid
already:

1. Stop the sender.
2. Look in accounting and at the bank for pay days after the backup. Upload no
   payment file again before the bank was checked, and file nothing at Inland
   Revenue that was filed: filing it again would file it twice.
3. Calculate those runs again, with the same dates and in the order they were
   first approved, and approve them: a run that was corrected, and then its
   correction.
4. Run `./deploy/payroll-nz/setup`, which starts the sender again.

A run calculated again gets the id the lost one had, so accounting does not book
it twice. Where its amounts differ, accounting already has an entry for this pay
run that is not the same: the pay run page says so, `journal send` lists the run
as `NOT_SAVED ID_IN_USE`, nothing is booked and a correction of it waits.
That answer can also come with equal amounts, when the lost run was a correction
of a run that had not been booked, because it then went without a link to it.

Check which amounts were paid. To have the books take the new ones,
record the lost run, with the run id from that line, and send again. This
reverses what accounting holds under that id, so first look that it is this
run's entry: runs calculated again in another order can take each other's ids.

```sh
docker compose -p magntre-payroll -f deploy/payroll-nz/compose.yaml run --rm -T payroll \
  journal lost --tenant "$(cat /etc/magntre-payroll/tenant)" --run RUN-ID
```

with `PAYROLL_HOME` and `PAYROLL_CA` set. The next send then reverses the lost
run's entry and books this one.

A known limit: a run that accounting had answered `NOT_SAVED`, whose correction
was booked before the restore, can be booked beside that correction, and
`journal lost` does not take it out. Accounting then shows two entries for one
pay period: take the first run's entry out with a journal by hand.

A run approved by a version of payroll from before these ids was sent under its
own run id. Lost and calculated again, it is a new run to accounting: look for
its pay date in the books before you approve it.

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
