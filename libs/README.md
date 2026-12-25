# Libraries

- `api/` is what the browser interface and its server agree on: routes, answer
  types and error codes, and how a CSV file is split into rows, so that a heading
  picked in the browser is the one the server finds. Of the libraries here it imports only the sign-in names
  and error detail of `web/`.
- `web/` is what a browser interface of any plugin starts from: the styles,
  signing in, the session, the call to the API, the menu bar, notices, the
  formatting of amounts and days, and the checks of the built files. An app
  gives it its name, its sections and its own session shape, and its server
  serves the sign-in names in `web/src/routes.ts`. Its browser code imports only
  Angular, rxjs and itself; its build checks use only Node.
- `database/` is a plugin's own database: tenant transactions, numbered
  migrations, the check of roles and row-level security, and connection settings.
  Each plugin brings its own migrations, tables, roles and setting names.
- `sending/` is what `ird-nz` and `payments` share and nothing else uses: the
  operator commands, the commands about users, and the pages rendered on the
  server, which take their look from the styles of `web/`.
- `signin/` signs a person in at a provider and keeps the session: the provider
  client, link codes, users, sessions and their events. An app gives it its
  setting prefix, origin and cookie names and decides its own routes and
  permissions. The provider returns to `/auth/callback` on that origin, and a
  failed sign-in is sent to `/signin?error=`. The app keeps the tables `users`,
  `identities`, `link_codes`, `sessions` and `events` in its own database, as
  [accounting does](../apps/accounting/migrations/0002_users.sql), with the
  lookups of [finding the tenant](../docs/adr/0004-finding-the-tenant.md). A test
  provider is in `signin/test/`. Of the libraries here it imports only
  `database/` and the error codes of `api/`, and its tests the test
  certificates of `platform/`. The prefix names the provider settings:
  `<PREFIX>_SIGNIN_PROVIDERS` and, for each, `<PREFIX>_SIGNIN_<NAME>_ISSUER`,
  `_CLIENT_ID`, `_CLIENT_SECRET_FILE`, `_TENANTS` and `_LABEL`.
  `signin/src/web/` is what a web server puts in front of its routes, without
  importing a framework: the check of host, origin and media type, the security headers with
  a nonce for each page, the limits, the session and role check of one route,
  and the serving of a built interface. It also reads the server's
  `<PREFIX>_WEB_*` and `<PREFIX>_SESSION_*` settings, logs each request, answers
  errors with the codes of `api/`, and gives the options and the start of a
  NestJS application served over HTTPS with TLS 1.3. The app creates the
  application and names its media types, roles and permissions. The app's guard
  reads a request's body with `bodyReader` once it has admitted the request. `/api`, `/auth` and
  `/healthz` are never answered with the page.
  An app that renders its own pages reads `renderedSettings`, which asks for no
  built interface, and gives `listenWeb` its `routes`. It names a form media
  type, so that its forms send their origin. It answers a sign-in form and the return from the provider
  with `onward`, a page that goes on by itself: the content policy refuses a form
  redirected to another site, and the session cookie is not sent along a
  redirect that another site started. `pages`, such as `/people/:ref`, are the
  paths a sign-in may return to when asked with `page`; any other ends at `/`.
  `hasOtherLinkedUser` says whether someone else of the tenant can sign in.
  `confirm.ts` and `confirmAtProvider` confirm a change in one of the three ways
  of [ADR 0005](../docs/adr/0005-sign-in.md). The app gives `apply`, which makes
  its pending change effective in the same transaction and returns false when
  nothing is pending; the id it is given must stand for one proposed value. The
  app copies `sql/confirmation_codes.sql` into its migrations, grants its server
  role `SELECT`, `INSERT` and `UPDATE` on the table, allows the event action
  `change_confirmed`, and prints the code of `issueChangeCode` beside only the
  last digits of what it confirms.
- `platform/` connects to the core and to other plugins: the TLS rules with a
  check of the whole certificate chain, gRPC calls, minting with a secret, and a
  token source. The token source reuses a token until fewer than 30 seconds of
  it remain, and keeps one for each target, tenant and set of methods.
- `ird-nz/` writes the files Inland Revenue takes, in
  [its own words](ird-nz/README.md). It imports only `nz-values`.
- `ledger/` is the ledger's client. Each call mints a token for the tenant and
  that method alone. The tenant given to it must come from a verified token or a
  signed-in user's session.
- `payments/` writes the file of wage payments that a person uploads to their
  bank: in New Zealand the BNZ import file, so the paying account must be at
  that bank. A macron is written without the macron; anything else the file
  cannot carry is refused. Start at `writeWageFile`. It imports no other
  library here.
- `nz-values/` is what payroll and Inland Revenue share: money in New Zealand
  dollars, calendar dates and input that cannot be read. It imports no other
  library here.
- `payroll-nz/` is New Zealand payroll calculation, in
  [its own words](payroll-nz/README.md). It imports only `nz-values`.
- `platform-target/` is what a plugin that receives calls uses: core's token
  verifier, the key fetch, the listener and the registration.

The `proto/` folders hold copies of the definitions in `core` and `ledger`, cut
down to what is called.

Each call has a deadline of 10 seconds. The ledger client sends a call again
only when it is answered `UNAUTHENTICATED`, once, with a fresh token. After a
deadline or a lost answer the call may have happened: a caller follows the
statuses in the ledger's contract, and sends the same key again.
