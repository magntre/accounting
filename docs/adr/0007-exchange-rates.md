# 0007. Foreign currency and exchange rates

Status: accepted, 2026-12-25

## Context

The books have one home currency. Money received, held and paid in another
currency has to be valued in it, at a rate that can be shown afterwards. The
ledger holds each currency separately and converts nothing.

## Decision

- Accounting holds the rates, per tenant, and the ledger never sees one.
- A rate comes from a file or is typed. Nothing fetches one and no source is
  built in.
- A rate keeps the decimal number its source prints and which way round it is
  quoted. No inverse is stored. Converting is integer arithmetic on that number,
  and half a minor unit or less goes down.
- Rates are only added. The newest for a currency and date is used. A date
  without one takes the latest of a few days before it, or is refused.
- A rate outside the plausible range of its currency is refused, and one far
  from the previous date needs confirming.
- Whatever uses a rate keeps the number, quote, date and source on its own row,
  so a later correction changes nothing booked.

## Consequences

Which currencies are switched on is one list, and EUR and USD are on it. The
usual ranges belong to the country module, since they depend on the home
currency. Nothing is revalued at a period end.
