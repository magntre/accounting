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
- `ReceiveInvoice` books in the transaction that keeps the delivery and answers
  without waiting for the ledger. Until the books are set up it answers
  `UNAVAILABLE`, on which the contract has a sender keep the invoice and try again.
- A booked invoice is one document, found again by the sender's id, with its tax
  rows. A later delivery adds only its new payments.
- The invoice debits the account with the role `receivable`, and credits the one
  with the role `sales` with the net and `tax_pending` with the tax. A payment
  debits the gateway's account, credits `receivable`, and moves its share of the
  tax to `tax`.
- An invoice number, and a payment id for its gateway, is taken once.
- An invoice open at the opening date takes over the one open item that has its
  number, currency and open amount and that no bank line pays: the item gets the
  sender's id, its only change.
- A sent invoice changes only through its sender. It is not paid from a bank
  line, removed as an open item or reversed by hand, and a delivery that changes
  what was booked is held for a person, as the contract says.
- That person releases it once the cause is fixed, accepts as sent the tax or the
  unpaid rest it is held for, or dismisses it. The return still works GST on an
  accepted sale at the standard rate, so accepting is for rounding. After correcting the books for a change by hand,
  they may adopt it: later deliveries are then compared with the changed invoice,
  and a payment on it is held, to be booked by hand too.
- A posting of it that the ledger refuses or finds in conflict stays on record as
  not posted; it is not given up.
