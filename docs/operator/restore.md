# Restore from an export

`books restore` puts the books of [an export](export.md) back: every table, the
kept files, and the journal, booked again in the ledger. It restores into a
tenant that holds nothing: install with `./deploy/setup`, but never run
`books setup` for that tenant first. Why it
works this way is [ADR 0019](../adr/0019-restoring-books.md). The end-to-end
test runs it against a real core and ledger. Tried on commit `c628faf2`, 2026-12-28:
an export of invented books restored into a new installation. Waiting entries,
and a changed provider address, were tried with invented books on 2026-12-29.

## Before you start

- The release must be the one that wrote the export: the database has to be at
  the `migration` its `manifest.json` names, and only that is checked. Its
  `commit`, when there is one, names the release that wrote it: a restore by
  another commit says so and goes on. Install the release that wrote it and run
  `migrate`, restore, then update. With the
  [installation bundle](../../deploy/README.md), on a new server, check out that
  release and run `./deploy/setup`, which migrates. Do not run an older release's
  `setup` over an installation that is in use. The `<tenant>` to restore into is
  then the one in the new server's `$MAGNTRE_HOME/tenant`, not the old server's.
- Restore into a new tenant, into a ledger that holds nothing of this one, or
  into the ledger the books came from when nothing was booked after the export.
  Entries booked after the export are not in the restored books and show as
  trial balance differences. The restore stops if the ledger holds other
  content under the key of a booked posting.
- Restore when nobody is booking. Until it ends, bookings of other books on the
  same server can be refused for a moment, to be tried again.

## Run it

The command takes the form of the `books` command under
[Books](../../deploy/README.md#books), with the folder that holds the file and
the password of the database's owner, which no other command is given. The file
must be readable by the container's user (uid 1000).

```sh
docker compose -p magntre --env-file "$MAGNTRE_HOME/images.env" -f deploy/compose.yaml \
  run --rm -T -v <folder>:/export \
  -v "$MAGNTRE_HOME/accounting-migrator/database.password:/migrator/database.password:ro" \
  -e ACCOUNTING_MIGRATOR_DATABASE=postgres://accounting_migrator@postgres:5432/accounting \
  -e ACCOUNTING_MIGRATOR_DATABASE_PASSWORD_FILE=/migrator/database.password \
  books books restore --tenant <tenant> --from /export/books.zip --dry-run
```

`--dry-run` reads and checks the file, loads it and takes the load back: nothing
is written in the database or the ledger, and the ledger is not asked. Run the
same line without it to restore. Restoring, unlike the dry run, needs the
[ledger and core settings](database-and-settings.md#settings) that posting needs,
with the grants of `ledger.ledgers`, `ledger.accounts`, `ledger.post` and
`ledger.read`. In the
bundle the `books` service has them. The
owner's connection is for this command and `migrate` alone: the server does not
start with it.

The command checks the file first and names what does not fit. It then loads
everything once and takes it back, books the entries in the ledger, compares the
ledger's trial balances with those of the export, and only then loads for good.
Nothing is kept in the database unless all of it is. If it stops after booking,
run it again: the same entries are not booked twice. A restore that cannot
finish says why, keeps nothing in the database and ends with 1 or 2.

## What it says

- Each posting that was `conflicted` is named and not booked again: the ledger
  held another entry under its key. Its trial balances can differ for that.
- Postings that were `pending` stay so: see
  [waiting entries](#entries-that-were-still-waiting).
- A difference in a trial balance is named by date, account code and currency.
  The books are restored all the same, and the command ends with 1.
- An export made with `--without-ledger` has no trial balances to compare.
- Sessions, sign-in codes, authenticators and assistant tokens are not in an
  export. After a restore, tell the people who use the books:
  - everyone signs in again;
  - an authenticator app is set up again, with a new
    [set-up code](sign-in-and-users.md#set-up-codes-for-the-authenticator)
    from you. The old entry in the app no longer works and can be deleted;
  - each assistant is [connected](browser-interface.md#ai-assistants) again,
    after that;
  - what an assistant had prepared and nobody had confirmed is gone, so it is
    asked for again.

  A user added but never signed in before the export cannot be given a new
  code, as their provider is not in the export: `disable` them and `add` them
  again. A sign-in already linked to other books on
  this server is restored unlinked. Each user without a sign-in is listed with
  the command that gives them a link code, and the command says so first if
  nobody can sign in.

The restore is noted in the events as `restored`, by the name in `--by`.

## Entries that were still waiting

An export can be taken while entries still wait for the ledger, as after a
crash. They are restored as waiting, and `accounting-outbox` books them once it
runs, or `books outbox deliver --tenant <tenant>` does. Enter nothing again: an
entry the ledger already holds is not booked twice, and a sender that sends the
same invoice or pay run again is answered as before. Until the ledger holds
them, the reports do not count them. A refused entry stays refused and listed.

If the ledger already holds some of them, the restore says how many and leaves
them out of the trial balance comparison, provided the ledger's lines are the
same. A difference it still names is not explained by a waiting entry. If the
ledger holds other content under a waiting entry's key, delivery marks that
entry `conflicted`.

## If the sign-in provider or its address changed

A sign-in is the provider's issuer address and the account there. If either
differs, a user who is listed as `linked` is refused with `not_linked`, and the
restore cannot tell. Some providers also give each application its own account
ids, so a new client registration can do the same.

If only the address or the client registration changed, keep the provider's
short name, such as `google`, change its [settings](sign-in-and-users.md) and
give a new code to each user that `books users list` shows as `linked`. `unlink`
also signs the user out and ends what else is
[listed there](sign-in-and-users.md):

```sh
books users unlink --tenant "$tenant" --user <user id>
books users code --tenant "$tenant" --user <user id>
```

The user types the code with their next sign-in. A code is for the short name
the user signed in with before. If you renamed the provider, `unlink` and
`disable` each user instead, then `add` them again with the new name.
