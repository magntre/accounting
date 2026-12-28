# Core, ledger and delivery

Tried on commit `c628faf2`, 2026-12-28: delivery with the ledger stopped and started
again, `outbox check`, `outbox verify` and `books ledger-check`.

## Delivery to the ledger

An entry is saved here first and then sent ([why](../adr/0002-posting-to-the-ledger.md)). Its state is one of:

| State | Meaning |
|---|---|
| `booked` | The ledger has it, under the entry id shown. |
| `pending` | The ledger has not answered, or refused this plugin. Fix the cause, then run `outbox deliver`. |
| `refused` | The ledger refused the entry, for example in a locked period. Once the cause is fixed, run the command again. `ALREADY_REVERSED` is permanent: the entry shown already reverses it. |
| `conflicted` | The ledger already has another entry under the same key, shown by its id. |

A command that saves an entry and cannot send it at once says `saved, on its way
to the books` and exits with 0: it is saved, so do not book it again. It exits
with 1 when the ledger refused it or holds another entry under its key.

`outbox deliver` sends what is pending, oldest first, and stops at the first that
stays pending. `outbox run` does the same every five seconds, so `serve` can run
without the ledger settings and the plugin's secret: it only saves, and a second
process sends. While something stays pending it tries once a minute, after ten
minutes once every ten, and says why when the reason changes. It never gives up.
Sending twice books once. The browser interface's server answers
`GET /api/postings/waiting` with how many postings have waited over 10 minutes,
as `outbox check` counts them. `outbox verify` reports an entry that the
ledger no longer has or holds differently, as after restoring an older ledger
backup. It repairs nothing.

## Core and ledger

The tenant is the one you name. The core must grant this plugin these scopes of
the ledger for it: see the
[tenant decision](../adr/0001-tenant-isolation.md).

| Scope | Needed by |
|---|---|
| `ledger.ledgers` | `setup` |
| `ledger.accounts`, `ledger.post` | `opening-balances --book`, `outbox deliver`, `outbox run`, `serve` |
| `ledger.read` | `books export`, `outbox verify`, the reports of `serve`; `outbox deliver`, `outbox run` and `serve` to send the reversal of a pay run |

Each call to the ledger is logged on standard error with the command, the tenant,
the method and the status; `serve` logs it with its other lines, on standard output.
