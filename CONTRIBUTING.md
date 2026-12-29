# Contributing

Thank you for your interest in Magntre Accounting. It is in early development,
so much is still moving. Everyone taking part follows the
[code of conduct](CODE_OF_CONDUCT.md).

## Before you start

- Open an issue before starting a large change.
- Report a vulnerability privately, as [SECURITY.md](SECURITY.md) describes.
- Check that the change belongs here. Ledgers, the journal and balances belong
  to the ledger. Identity, tokens and the plugin registry belong to the core.

## Development

You need Git and Docker Engine 25 or later with the Compose plugin. Every tool runs in a container
through `./dev`; [docs/dev/](docs/dev/README.md) covers the commands.

## Rules for code

The hard rules in [AGENTS.md](AGENTS.md) apply to every change.

## Pull requests

- Keep them small, one change at a time: about 500 lines without tests, about
  1,000 with them. SQL and docs count; lock files, licence lists and copied test
  vectors do not. Split before the review, not after.
- If existing code makes your change awkward, change that first.
- A change to what a user sees or does also changes its page in the
  [user guide](docs/guide/README.md), in the same pull request.
- Never include secrets, real personal data or private details.
- Sign off each commit (`git commit -s`).

Contributions are licensed under the [Apache License 2.0](LICENSE), as section 5
of the license describes.
