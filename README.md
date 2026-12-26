# Magntre Accounting

A New Zealand friendly accounting system, built as a plugin of the Magntre
platform. It keeps its books in the platform's ledger and gets its tokens from
the platform's core.

It is in early development: there is nothing to use yet. What exists is the
start of the app, which [prepares its database](docs/operator/commands.md), and a
[connection test](apps/connection-test/README.md) that shows a Node client
working with a real core and ledger.

A [New Zealand payroll library](libs/payroll-nz/README.md) is being built beside
it. It cannot run a payroll yet.

An installation made with the [bundle](deploy/README.md) holds one business for
now.

- [Contributing](CONTRIBUTING.md) and [development commands](docs/dev/README.md)
- [Security](SECURITY.md)

Licensed under [Apache-2.0](LICENSE).
