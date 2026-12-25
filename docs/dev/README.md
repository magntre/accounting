# Development

You need Git and Docker with the Compose plugin. Nothing else runs on the host.

```sh
./dev npm ci
./dev nx run-many -t typecheck test build
./ci/database.sh
./apps/connection-test/run.sh
./apps/accounting/test/run.sh
```

`./dev <service> <arguments>` runs `node`, `npm` or `nx` in a container with the
repository mounted. `ci/database.sh` starts a throwaway PostgreSQL for the tests in
`apps/accounting/test/database/`; CI runs it on every pull request.

`apps/accounting/test/run.sh` books opening balances into a real ledger, stops and
repeats delivery, and compares the trial balance with the file. It builds `core`
and `ledger` as the [connection test](../../apps/connection-test/README.md) does,
with the same settings, and is run by hand.

A migration takes the next free number and runs in one transaction. Tables go in
the `public` schema, the only one the check reads. A new table needs forced row-level
security, its policy and its line in `expectedTables` in
`apps/accounting/src/database/check.ts`.

A posting and its lines are written in one transaction, as `pending`. It is
settled once: `booked` with the ledger's entry, `refused`, which frees its external
id, or `conflicted`, which keeps it taken. Package licences are recorded in [licenses.md](licenses.md).
