# Updating, and going back

An update is `./deploy/setup`, run again from a newer checkout
([setting up](../../deploy/README.md#setting-up)).

Tried on 2026-12-27: the dump, the restore and the way back as written here,
updating from commit `edf2c54c` to `142f8853` with a migration made to fail,
once before any of accounting's migrations applied and once after nine had.
The old version pinned an older ledger, so the ledger was updated too.
Afterwards every table of both databases, and the debits and credits of every
account in the ledger, matched what they were at the dump. On 2026-12-29 the
update from `d921352b` to `acf357ac` and the way back from the dumps were run
again with invented books: after each, the user and the booked opening entry were
listed and `./deploy/check` found nothing to attend to. The tables were not
compared that time. Later the same day both ways back were tried from `7161338a`,
with invented books and migrations made to fail: an export made after each
matched one made before the update, apart from the record of the exports.

## Before you update

There are no backups yet, and a database that has been migrated cannot be moved
back. Note the commit you run now, stop what writes, and copy both databases to a
folder outside the checkout.

After a failed attempt, keep the dumps and the commit you noted. If the old
version has run since, people may have worked: before the next attempt make new
dumps, with the commands below except `git rev-parse`, which would now name the
new version.

```sh
export MAGNTRE_HOME=/etc/magntre MAGNTRE_CA=/etc/magntre/ca
compose() {
  docker compose -p magntre --env-file "$MAGNTRE_HOME/images.env" -f deploy/compose.yaml "$@"
}
git rev-parse HEAD
compose stop accounting accounting-outbox accounting-feed ledger
dumps=/root/magntre-dumps-$(date +%Y%m%d-%H%M%S)
(
  umask 077
  mkdir "$dumps" && echo "$dumps"
  compose exec -T -u postgres postgres pg_dump -Fc accounting > "$dumps/accounting.dump"
  compose exec -T -u postgres postgres pg_dump -Fc ledger > "$dumps/ledger.dump"
)
```

Go on only when both dumps ran without an error. They hold everything in the
books, so keep them as safe as [an export](export.md#keep-the-file-safe), and
note the folder's name. Then check out the new version and run `./deploy/setup`.
For the newest version, which is the `main` branch:

```sh
git fetch
git checkout origin/main
./deploy/setup
```

Once a year has been [marked final](../guide/reports.md#mark-the-year-final) while bank lines up to
its end were not coded, do not go back to a version from before the Fixed assets
page: its CSV download of that kept version would fail.

## If setup stops at a migration

`setup` stops accounting, the delivery to the ledger, the bank feed listener and
the ledger before it migrates, and says to have the dumps first. It starts
accounting only when every migration has been applied and `books check` has
passed. When one of those steps fails it says which, and what stays stopped:

```text
0062_bill_approval.sql: division by zero
setup: migrating accounting's database failed; accounting stays stopped until setup succeeds
```

Accounting, the delivery and the listener stay stopped; the core and the ledger
run. People cannot sign in until `setup` succeeds or the old version is started
again. `setup` starts neither by itself. If the ledger's migration is the one
that fails, the ledger stays stopped too, and `setup` gives none of the advice
below. Nor does it when a later step fails, such as the ledger registering or the
web server starting: the databases may be migrated by then, so to go back, put
them back from the dumps as [below](#migrations-were-applied).

## Going back

Each migration is applied whole or not at all, and the ones before a failing one
stay applied. After a failure of accounting's migration or of `books check`,
`setup` says which of these is the case. It counts the migrations applied before
the update's first attempt and now, so running it again does not change the
answer.

### Nothing was changed

```text
setup: nothing was changed, start the old version with:
```

The line after it is a command: run it as it is printed. It puts back the images
the old version ran, which `setup` kept in `images.env.previous` in
`MAGNTRE_HOME`, and starts accounting, the delivery and the listener from them.
The core and the ledger stay as the new version left them, and the checkout
stays at the new version, so the next `./deploy/setup` is the next attempt at the
update. If the old version does not start that way, check out the commit you
noted and run its `setup`.

### Migrations were applied

```text
setup: 9 migrations were applied, the old version will not start; restore the dumps: docs/operator/updating.md
```

The same holds if `setup` says it cannot tell whether a migration was applied,
or that the core or the ledger was updated too.
Put both databases back from the dumps, with `dumps` set to their folder, then
check out the commit you noted and run its `setup`. In a new shell, first run the
`export` line and the `compose` function [above](#before-you-update) again.
**This removes everything saved since the dumps were made.**

```sh
compose stop accounting accounting-outbox accounting-feed ledger
for database in accounting ledger; do
  compose exec -T -u postgres postgres pg_restore -d postgres --clean --create --exit-on-error \
    < "$dumps/$database.dump" || break
done
```

Go on only when both restores ran without an error. After a failed one the two
databases may not match: put the cause right and run the loop again. Then:

```sh
umask 022
git checkout <commit>
./deploy/setup
```

`setup` gives this advice from the first update that has it. A new installation
has no old version to go back to, and is told nothing.
