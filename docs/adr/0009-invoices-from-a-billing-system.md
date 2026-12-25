# 0009. Invoices from a billing system

Status: accepted, 2026-12-25

## Context

A billing system creates and sends invoices, and the books have to hear of them
and their payments. The contract is `magntre.invoices.v1`, whose page is
`docs/plugins/invoices.md` in `magntre/contract-accounting`.

## Decision

- Accounting implements the contract from a pinned copy, on the listener that
  serves bank feeds, under the scope `accounting.invoices`. The core grants a
  caller each scope on its own, so a feed gets no invoice call.
- A contact is one row per tenant and source id. A request with an earlier
  `changed_at` than the stored one changes nothing, as the contract's page says.
  It is not a booked fact. Nothing of it is logged or sent to the ledger.
- Until invoices are read and booked, `ReceiveInvoice` answers `UNAVAILABLE`, on
  which the contract has a sender keep the invoice and try again.
