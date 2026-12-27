# 0015. Carrying money in another currency

Status: accepted with the plan for EUR and USD, 2026-12-26, amended 2026-12-28

## Context

A bank or clearing account in another currency is worth something in the home
currency, and money leaving it gives up part of that value
([0007](0007-exchange-rates.md) says how one amount is converted).

## Decision

- Each movement of such an account is kept with its amount and its home value,
  is only ever added, and their sum is the value the account carries. A posting
  has one movement for each account and currency.
- Money in adds its own value. Money out gives up the weighted average, and all
  that is carried when the balance is emptied. A line found late is valued at the
  average up to its date, and nothing booked is computed again. Where
  that would take all the value while money stays, it is valued at the average
  of what is held now.
  The balance held now is always right. A day between a late line and now may
  show a value left over, above or below zero, against little or no money, since
  what was booked on that day stays as it was.
- A bill in another currency gives up the home value it was booked at in
  proportion to what has been paid of it, so the payment that clears it gives up
  all that is left. What each payment gave up is kept with it. The difference
  from the money paid is a gain or loss.
- A bank account does not go below zero. A clearing account may, because a payout
  can arrive before the payments it holds: the excess is valued at the payout's
  rate. When money in brings the balance back to zero or past it, what is over is
  carried at that money's own rate and the rest of the value is a gain or loss,
  taken from that movement's home value in the same posting.
- A clearing account takes its role only before anything is booked to it.

## A credit note on a document in another currency

A credit corrects the sale or purchase, so it takes the rate kept on the invoice
or bill, never the rate of its own date. A credit itself makes no gain or loss.

- The sales or purchases and their GST are taken back at the rate kept on the
  document. That reading of the GST is our own until Inland Revenue confirms it.
- A credit of money still owed gives up the home value carried, in proportion,
  as a payment does. The credit or payment that leaves nothing owed takes all
  that is left, so no cent stays behind.
- A credit of money already paid is valued at the document's rate too. What is
  left owing back is carried below zero at that rate, and the refund releases it
  as a payment would, so the difference to the money refunded is the gain or
  loss. GST a supplier's credit gives back, and money it moves to other lines,
  are counted for the return at the bill's rate.
- Money a supplier owes on one bill set off against another in the same currency
  releases both at their own rates, as a refund and a payment would, so the
  difference between the two home values is a gain or loss. No money moves, but
  both balances are settled.

An example with invented rates, in USD for one NZD:

| Date | What happens | NZD |
|---|---|---|
| 10 March | Invoice of USD 230.00 with GST of USD 30.00, at 0.6000 | 383.33: sales 333.33, GST 50.00 |
| 5 April | Credit of USD 69.00; the day's rate of 0.5800 is not used | sales 100.00 and GST 15.00 taken back, 115.00 given up |
| 20 April | The USD 161.00 left is paid into a USD account, at 0.5700 | 282.46 received, 268.33 given up, a gain of 14.13 |

The GST return holds sales with GST of 268.33, and GST of 35.00.

## Consequences

First in, first out is not supported. Nothing is revalued at a period end: no
entry is booked and no carried value changes, though a report may show foreign
balances at a later rate.
