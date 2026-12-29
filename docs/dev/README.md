# Development

You need Git and Docker Engine 25 or later with the Compose plugin. Nothing else runs on the host.

```sh
./dev npm ci
./dev nx run-many -t check-types test build
./ci/database.sh
./apps/connection-test/run.sh
./apps/accounting/test/run.sh
./apps/accounting/test/pay-run.sh
./dev e2e
```

`check-types` is what CI runs: projects with the same compiler settings are
checked in one run (`deploy/types/`), and Angular templates by `build`. One
project alone is still `./dev nx typecheck <project>`.

`libs/ledger/proto/ledger.proto` is a copy from `magntre/contract-ledger`, and
`proto/magntre/bank/v1/bank.proto`, `proto/magntre/invoices/v1/invoices.proto` and
`proto/magntre/payroll/v1/payroll.proto` are copies from
`magntre/contract-accounting`, and
`proto/magntre/filing/v1/filing.proto` is a copy from
`magntre/contract-filing`, as `proto/magntre/payment/v1/payment.proto` is from
`magntre/contract-payment`. A change is made there first, then copied, with the
commit and hash in the `contract.test.ts` beside the copy's user.

The web app is `apps/web`. `./dev nx build web` writes static files to
`dist/apps/web` and fails on the usual breaches of the content security policy:
inline scripts, styles or handlers, a `base` element, a load from another origin
or by a relative address. The policy itself stays the guard in the browser.

The server that serves these files replaces every `__CSP_NONCE__` in
`index.html` with a fresh nonce on each response, names the same nonce in
`style-src`, allows fonts from its own origin (`font-src 'self'`), and serves
the files from the root of its origin. The initial load has a size budget in
`apps/web/angular.json`, and the build and CI print what is left of it. Colours,
type and sizes are in `libs/web/src/styles/tokens.css`. `base.css` beside it is
what the sign-in page needs; `pages.css`, `tables.css` and `print.css` come with the
signed-in pages, so a rule for those goes there.

A question asked before something is changed puts the focus on the answer that
changes nothing, so pressing Enter twice never does it. Give each new such
question a browser test of that.

`./dev <service> <arguments>` runs `node`, `npm` or `nx` in a container with the
repository mounted. `ci/database.sh` starts a throwaway PostgreSQL for the tests in
`apps/accounting/test/database/`; CI runs it on every pull request. A test drops its
database without `WITH (FORCE)`: a closed pool's connections may still be leaving, and forcing them out fails the
run after its last test.

`apps/accounting/test/database/made-up-books.test.ts` sends invoices, payments and credit notes, made up from a fixed
seed, through the same functions the API uses, and after each step compares the books with figures worked out from the
list of steps. A failure prints the seed and a short list of steps that still fails. CI runs a few seeds; a longer run
takes the number of seeds, the steps in each and the first seed:

```sh
./dev node-db apps/accounting/test/made-up-books/run.ts 100 60 1
```

`apps/accounting/test/run.sh` books opening balances into a real ledger, stops and
repeats delivery, and compares the trial balance with the file. It then converts
money into another currency and exports the books, and compares the export's
journal with the ledger's lines. It builds `core` and `ledger` as the
[connection test](../../apps/connection-test/README.md) does, with the same
settings, and is run by hand. Run it after changing what accounting asks the
ledger: unit tests use stand-ins, which `apps/accounting/test/ledger-refusals.ts`
makes refuse the dates the ledger refuses, and nothing more.

`apps/accounting/test/pay-run.sh` calculates and approves a pay run in payroll,
sends it with `journal send` through a real token and listener, and compares the
entry in accounting and the balances in the ledger with figures worked out by
hand: first held for a missing account, then booked, sent again with
`journal again` to an accounting database restored from before it, then replaced.
Last, it restores payroll from before a run and calculates that run again.
It is run by hand too. Payroll has no command that calculates a run yet, so
`apps/payroll-nz/test/end-to-end/driver.ts` does that step.

CI does not run `apps/connection-test/run.sh`, `apps/accounting/test/run.sh`,
`apps/accounting/test/pay-run.sh` or `./dev pictures`, so a change can break one
of them unnoticed. A maintainer runs all four, one after the other, once a day on
the newest `main`, when the machine is quiet. The long run of the made-up books is
not in CI either: run it once a week and before each round of QA, while nothing
else is building. A statement timeout under load is not a failure when the same
seed passes on its own; note it.

A migration takes the next free number and runs in one transaction. The build
refuses a new one that is not numbered above every one on main in its folder, as
a running database would (`ci/migration-order.sh`). Tables go in
the `public` schema, the only one the check reads. A new table needs forced row-level
security, its policy and its line in `expectedTables` in
`apps/accounting/src/database/check.ts`.

A posting and its lines are written in one transaction, as `pending`. It is
settled once: `booked` with the ledger's entry, `refused`, which frees its external
id, or `conflicted`, which keeps it taken.

Time a query as `accounting_server`, never as `postgres`: a superuser is not held by row-level security, so its plan
can use an index the server's plan cannot. Under a policy a condition may reach an index only through functions marked
leakproof, and joining text is not one, so `external_id = 'acc:bill/' || id` reads every posting. Look a posting up with
`postingsByKey` in `apps/accounting/src/outbox/by-key.ts`, which works the key out first; a test refuses the other form. A list of
joined keys is given as `= ANY(ARRAY(SELECT …))`, not as `IN (SELECT …)`.
In `psql`, `SET ROLE accounting_server;` and `SELECT set_config('app.tenant_id', '<tenant>', false);` before
`EXPLAIN (ANALYZE)`.

The browser tests are described in [browser-tests.md](browser-tests.md). Package licences are
recorded in [licenses.md](licenses.md).

At each release, `released` in `apps/accounting/src/assistants/released.ts` is set to
`releasedView(levels, additions)`, with `levels` the highest level of each tick. From then on a test refuses a tool or a
field added to a tick without its own entry in `libs/api/src/assistant-ticks.ts`.

The first entry in `additions` needs these done first, as none of them is done yet:

- record in the `assistant_allowed` event which levels were allowed;
- send the allow-more request from the window in a browser test, and tie the stored level to what `mcp.ts` serves in a
  test;
- where a row field is left out, leave out any total or count that gives it away.

A maintainer takes Dependabot's pull requests: reads the diff, records new versions and their licences in
[licenses.md](licenses.md), and merges through the merge queue when the checks are green. Dependabot opens Playwright's
package and image apart, and the maintainer adds one to the other's pull request. A new major version of PostgreSQL needs
an upgrade of installed data, so it is never merged on green checks alone.

Two new major versions are not offered. Node is the current long-term release, and it moves each autumn, when the next
even version becomes that release: images, `engines` and `@types/node` in one pull request. TypeScript stays on 6 while
nx and the web framework refuse 7. Security updates are not held back by either rule.
