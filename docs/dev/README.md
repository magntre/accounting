# Development

You need Git and Docker with the Compose plugin. Nothing else runs on the host.

```sh
./dev npm ci
./dev nx run-many -t typecheck test build
./ci/database.sh
./apps/connection-test/run.sh
./dev e2e
```

`./dev <service> <arguments>` runs `node`, `npm` or `nx` in a container with the
repository mounted. `ci/database.sh` starts a throwaway PostgreSQL for the tests in
`apps/accounting/test/database/`; CI runs it on every pull request.

A migration takes the next free number and runs in one transaction. Tables go in
the `public` schema, the only one the check reads. A new table needs forced row-level
security, its policy and its line in `expectedTables` in
`apps/accounting/src/database/check.ts`.

A posting and its lines are written in one transaction, as `pending`. It is
settled once: `booked` with the ledger's entry, `refused`, which frees its external
id, or `conflicted`, which keeps it taken.

The browser tests are described in [browser-tests.md](browser-tests.md). Package licences are
recorded in [licenses.md](licenses.md).
