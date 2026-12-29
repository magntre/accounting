# 0009. Invoices from a billing system

Status: accepted, 2026-12-25, amended 2026-12-29

## Context

A billing system creates and sends invoices, and the books have to hear of them
and their payments. The contract is `magntre.invoices.v1`, whose page is
`docs/plugins/invoices.md` in `magntre/contract-accounting`.

## Decision

- Accounting implements the contract from a pinned copy, on the listener that
  serves bank feeds, under the scope `accounting.invoices`. The core grants a
  caller each scope on its own, so a feed gets no invoice call.
- A sent contact is one row per tenant and source id. A contact named when a
  bank line is coded has no source id, and every contact has an id of the books'
  own. A request with an earlier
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
  tax to `tax`. On the invoice basis, which the settings do not offer yet, the
  invoice credits `tax` with it at once and a payment moves none; a payment dated
  before the invoice makes the GST count in the return from that date.
  Where books start on the invoice basis, an invoice or bill that was already
  owed at the start had its GST returned in the old books: it has no due for that
  GST when paid, a credit takes it back, and it belongs in the opening balance of
  `tax`. An invoice the billing system sends from before the books, released onto
  their first open day, credits its GST to `opening_balances`, not to `tax`.
- An invoice in EUR or USD keeps its amounts in that currency. Its sales and tax
  are converted at the rate of its time of supply, the earlier of its date and any
  payment delivered with it when it is booked ([0007](0007-exchange-rates.md)). The role `fx_clearing` holds the
  home side of what is receivable. A payment adds the money to the gateway's
  account at the rate of its own date ([0015](0015-carrying-foreign-money.md)),
  moves the tax at the invoice's rate, and books the difference to `fx_result`.
  Without a rate, or with a payment in another currency, the delivery is held with
  `NO_RATE`.
- An invoice number, and a payment id for its gateway, is taken once. The
  number of an open item is taken too.
- While an account role that a delivery needs has no account, the delivery is
  answered `UNAVAILABLE` with the role named, and nothing of it is kept.
- An invoice open at the opening date takes over the one open item that has its
  number, currency and open amount and that no bank line pays: the item gets the
  sender's id and the sender's contact, its only changes. The contact it had was
  found by the name on the item; the sender says who was invoiced.
- An invoice dated up to the opening date, paid after it and matching no open
  item, is held: the books do not know whether the old system counted the sale.
  An owner may book it on the first day after both the opening date and the last
  close, with only the payments dated after the opening date. The sale then counts
  from that day. It stays held when part was paid earlier, or when it has GST and
  the basis for its date is neither payments nor invoice; on the invoice basis
  that GST counts as returned before the books. One paid in full up to the
  opening date is kept and not booked.
- A release takes an item over in the same way, whatever name is on it: old
  systems spell a customer differently. It is refused, not booked and not taken
  over, while open items have the sale's number and not exactly one of them has
  its currency and open amount with no payment or credit.
- Once an owner has dismissed an invoice that was never booked, no later delivery
  of its id is booked by itself: a changed one is held as `DISMISSED_BEFORE` for
  the owner, who may have entered the sale another way.
- A person may leave out of the books an invoice whose own entry the ledger
  refused, while no payment, credit note or refund of it is recorded. Its
  document is marked removed and stays on record, nothing goes to the ledger and
  its number is free. The same content sent again is answered as unchanged.
  Another copy is held as `DISMISSED_BEFORE`, except that one which only cancels
  the unpaid sale asks nobody. Releasing it books the sale as first accepted,
  and a change to it stays held.
- Dismissing a held delivery of a booked invoice sets aside its payments that are
  not booked, by gateway and payment id with amount, currency and date. Later
  copies are judged without those that come back unchanged, so the sender is
  answered as usual. One that comes back changed holds the delivery as
  `DISMISSED_BEFORE`. Money set aside still counts towards a closed invoice being
  paid. What was set aside is never removed, and the invoice's page shows it.
- A document keeps the name written on it and points to its contact, so a
  renamed contact keeps its documents. It takes a contact once, from empty,
  except by the taking over above.
- A sent invoice changes only through its sender. It is not paid from a bank
  line, removed as an open item or reversed by hand, and a delivery that changes
  what was booked is held for a person, as the contract says. A credit note may
  be entered against it by hand: it is a new booked fact beside the invoice,
  changes nothing that was sent, and is how a credit reaches the books while a
  sender's own credit notes are held. Once a sender's credit notes are booked,
  one that may repeat a credit entered by hand is held for a person, so that
  nothing is credited twice.
- Money such a credit leaves owing back may be recorded by hand in the same way,
  as a refund out of a gateway clearing account, and undone by hand. A
  delivery with a refund of the sender's own is held, since booking those is not
  built. Once it is, one that may repeat a refund entered by hand stays held for
  a person.
- A posting of it that the ledger refuses or finds in conflict stays on record as
  not posted; it is not given up.
- When the refused one is the invoice's own entry, nothing is booked against the
  invoice in the ledger and a person finds it in the held list. Deliveries are
  answered as before: a repeat is unchanged, and a new payment is accepted and
  waits. It cannot be dismissed. A person releases it, which books the entry again, on the first
  open day where its day is closed ([0020](0020-booking-on-the-first-open-day.md)).
