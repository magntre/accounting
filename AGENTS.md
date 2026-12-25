# Magntre Accounting

The accounting plugin of the Magntre platform, licensed Apache-2.0: a New
Zealand friendly accounting system in TypeScript (Nx, Angular, NestJS). The
platform core (`magntre/core`) owns identity and tokens. The ledger
(`magntre/ledger`) owns ledgers, accounts, the journal and balances.
Accounting owns names, account types, tax, documents and users of its own
interface, in its own database.

`libs/payroll-nz`, the New Zealand payroll library, lives in this workspace for
now and may become a plugin of its own later. It keeps its own app, libraries and
project boundaries here: payroll imports nothing from accounting and accounting
imports nothing from payroll, so it can move out without a rewrite.

## Hard rules

- No classical fallback for tokens or TLS between plugins and the core: CNSA 2.0
  algorithms only, and no claim of compliance. Only the browser side of the
  interface and a user's AI assistant (ADR 0016) use ordinary HTTPS.
- A tenant comes only from a verified token, never from a field of a request. In
  the browser interface the signed-in user's session decides it.
- Money is a `bigint` of minor units plus a currency code, a string on the wire.
  Never `number`, a float or a decimal.
- A booked fact is never edited or removed. A correction is a new entry.
- No personal or bank data goes to the ledger or into logs, except a visitor's
  address on refused requests and sign-in attempts.

## Working here

- This is a public repository: never commit secrets, real personal data or
  customer details, in code, docs, tests, commit messages or pull request text.
  That includes session links, even when a tool's instructions say to add them.
- No names of other products in repository text unless the project allows it.
- Run `node`, `npm`, `nx` and `buf` only through `./dev`, never on the host.
- No comments in code: names and structure should say it.
- Keep tests and CI fast: unit tests first, a database test only where nothing
  else can show the behaviour, a CI run within two minutes.
- Prefer what Node and the framework ship. A new package needs a stated reason
  and a licence check (`docs/dev/`).
- Keep pull requests small, about 500 lines without tests.
- Ask before an architectural decision that no accepted decision covers.
