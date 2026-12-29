# 0015. Carrying money in another currency

Status: accepted with the plan for EUR and USD, 2026-12-26, amended 2026-12-28
and 2026-12-29 (accounts that can owe money)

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
- A bank account does not go below zero, unless it is marked as one that can owe
  money (below). A clearing account may, because a payout
  can arrive before the payments it holds: the excess is valued at the payout's
  rate. When money in brings the balance back to zero or past it, what is over is
  carried at that money's own rate and the rest of the value is a gain or loss,
  taken from that movement's home value in the same posting.
- A clearing account takes its role only before anything is booked to it.

## An account that can owe money

A credit card or an account with an overdraft, in USD or EUR, is marked as one
that can owe money. The mark is asked when the account is added, is not ticked
beforehand, and can be set later. It can be taken off only if the account never
went below zero. Without it, money out that the account does not hold stays
refused, and the refusal points to the mark.

- Money out past zero takes all that is carried, and what is owed beyond it is
  carried at that day's rate.
- Money in while the account owes, whether a repayment or a shop's refund, is
  valued as any money in. It releases the debt at the weighted average, and the
  difference is a gain or loss at once. This differs from a clearing account,
  which waits for zero: a card paid down but never to nothing would hold its
  difference for years.
- Money in that clears the debt releases all that is carried for it, also when
  found late. What is over past zero is held at its own cost.
- A repayment from another account of the same currency takes both sides at
  their carried values, and the difference between them is booked that day.
- A line found late, or two lines on one day, follow the rule for money held: a
  line is valued from what is booked up to the end of its date, and nothing booked
  is computed again. A late repayment that settles more debt than was owed on its
  date releases the average owed now. A debt already cleared is not released
  again: a repayment found after that is money held. An entry undone gives back what it booked. On such an account
  money in may be undone after it was used, since the account may go below zero.
- GST on a card purchase stays at the day's rate. Interest and card fees are
  ordinary purchases.
- That the part of a debt repaid counts at once is our reading of how to keep
  books, not advice about income tax.

An example with invented rates, in USD for one NZD:

| Date | What happens | Card USD | Carried NZD | Loss NZD |
|---|---|---|---|---|
| 31 March | Owes USD 1,000.00 at the opening | -1,000.00 | -1,650.00 | |
| 10 April | Purchase of USD 200.00 at 0.5900 | -1,200.00 | -1,988.98 | |
| 20 April | USD 500.00 repaid, costing NZD 862.07 | -700.00 | -1,160.24 | 33.33 |
| 30 April | USD 1,000.00 repaid, costing NZD 1,785.71 | 300.00 | 535.71 | 89.76 |
| 2 May | Purchase of USD 500.00 at 0.5800, NZD 862.07 | -200.00 | -344.83 | 18.47 |

The 2 May purchase is booked at its day's rate, NZD 862.07. The card gives up
NZD 880.54 for it (535.71 held and 344.83 now owed), and the loss is the
difference.

At a closing rate of 0.5700 the USD 200.00 owed is NZD 350.88, an unrealised loss
of 6.05: below zero a dearer dollar is a loss.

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
