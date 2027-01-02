# 0005. Storing tax

Status: accepted, 2026-12-25, amended 2026-12-28 and 2026-12-29

## Context

Tax rules belong to a country and change by date. What was booked must stay as
it was booked, and the general part of accounting knows no country.

## Decision

- A tenant has one registration for each country, and the registration has dated
  settings: basis, filing frequency, cycle end month, balance month and
  rounding method. A setting is added, never changed. A row means registered;
  cancellation needs a form of its own when it is built.
- A registration entered by mistake is taken back whole, with its settings,
  while no tax is booked and no return is recorded. It is not a booked fact
  until something rests on it; the events keep who did both and what was
  removed. An answer of "not registered" belongs to no registration and stays.
- A setting that the country module cannot work is refused when it is written
  and again wherever it is read.
- Taxable periods are computed by the country module from the settings. A period
  is stored once a return needs it, with the return.
- A return is recorded as filed from a saved preview: the boxes and the dues it
  listed. Each item keeps the day it was counted on. Where box 15 differs from
  the tax of those dues, the difference is
  posted between the accounts with the roles `tax` and `tax_rounding`.
- A period filed elsewhere is stored with no figures and takes its dues, but
  no purchase whose supply information is not held. What is booked into it later
  is late. It states what happened in another system, so a wrong one is removed
  and its dues freed, from the latest backwards, while no return made here, and
  no change, is recorded for that period or a later one.
- A change to a recorded return is a new version of it, asked for and then
  accepted or declined by Inland Revenue. A request reserves the dues it adds;
  declining releases them. Only an accepted version counts, and its rounding is
  posted then. No version is edited. For a period filed elsewhere, which has no
  figures here, a version's boxes and entries are the change only.
- A return recorded here by mistake is withdrawn: the newest one, with no change
  asked for or accepted. The withdrawal is a row of its own with who, when and
  why, and says whether the return was never sent or was sent with other figures
  or on another day. The return stays listed and nothing counts it: its items are
  freed, its rounding is reversed, and the period is recorded again as the next
  version. Once these books send returns themselves, one that Inland Revenue
  answered cannot be withdrawn as never sent.
- Supply information held later is a dated record beside the bill or the coding
  of a bank line, not a change to what was booked. Its tax counts from the later of the due and that day.
- A purchase claimed in a later return than the one its payment falls in (its
  invoice, on the invoice basis) needs one of the reasons in GSTA 1985 s 20(3)
  when that return's period begins more than two years after the earlier of the
  payment and the invoice date, also when only the tax invoice came late: the
  day it was held does not start the two years again. A bill first paid in the
  period is not late, however old it is. This is our own reading, not confirmed
  by Inland Revenue. The day of that payment or invoice is kept with the return
  item, so a payment undone later does not move it in a filed return.
- Tax that will not be claimed is written off by a posting of its own, from the
  tax account back to the line's account, one for each due. Its due stays as
  booked and no return takes it while the write-off stands. Only an undo of the
  write-off that the books have taken ends it, and until then the payment it came
  from is not undone.
- A supplier's credit that leaves less tax on a bill line than was claimed adds
  a due of its own kind, dated the day the credit is received, for the difference, and posts it from
  tax pending to the tax account. The claimed due stays as booked, the return
  takes the new one as an adjustment, and the payment that claimed the tax is
  then not undone. Where the line's tax was never claimed, for want of its tax
  invoice, the credit instead adds a negative ordinary due for each payment it
  lessens, naming that payment's due: a return takes it only with that due, and
  a write-off of that due writes off what is left.
- Where that credit frees money on a bill line while other lines still wait for
  money, the money pays those lines as a payment on the credit's day would: an
  ordinary due for each, under the credit's posting. This is our own reading of
  the payments basis, not confirmed by Inland Revenue.
- A supplier's money owed back that is set off against another of their bills is
  one posting within payable, and a payment of that bill alone: its tax falls due
  that day. The credited bill gets no due. This is our own reading of the
  payments basis, not confirmed by Inland Revenue.
- A sales credit claims and releases nothing when it is saved. The next receipt
  spreads what was paid over the lines again, and the last receipt brings the
  total tax to what is left of the invoice.
- A credit that leaves nothing owed has no next payment. Where what was counted
  differs, under a tax code, from what the document keeps, the credit adds a due
  for the difference, marked as closing, in the period of the credit's date (a
  supplier's: the day it was received) or the first one not filed. Where
  only the tax differs no box changes and the amount moves between tax pending
  and tax. Tax off by more than rounding from what
  the difference in price carries at the lines' rate refuses the credit. This
  is our own reading of GSTA 1985 s 25(2), (4) and (5), not confirmed by Inland
  Revenue.
- A bad debt written off is a credit of its own kind against an expense account,
  for all or a part of what an invoice is owed, in the books' own currency. Its
  tax is the written off share of the invoice's tax, rounded down, spread over
  the lines. Where that tax was returned (the invoice basis), it is a due of its
  own kind dated the day of the write-off, taken in the return as a credit
  adjustment, and the invoice's own dues stay as booked. Where it was not (the
  payments basis), the write-off takes the tax from tax pending and adds no due:
  there is nothing to claim back (GSTA 1985 s 26(1AB)).
- Money taken from a customer before there is an invoice is held on the
  account with the role `money_held` and kept by contact, and the person says
  what it is: there is no default. A deposit on an agreed sale is a payment for
  that sale (GSTA 1985 s 9(1)), so on the payments basis it takes the sale's
  code on the day it is received: a tax row and a due, and its tax goes from the
  account with the role `tax_pending` to the one with the role `tax`. Money paid
  too much, by mistake or with nothing agreed is outside GST until it is used.
  That is our own reading, not confirmed by Inland Revenue: the Act says nothing
  about an overpayment that we found. A taxed deposit on the invoice and hybrid
  bases is refused until its invoice is made, and a voucher is refused until it
  is built.
- Using held money on an invoice is a payment of that invoice, with its dues,
  and in the same entry a negative tax row and due that give back the deposit's
  GST in proportion, both dated the day of the use. The deposit's own row is
  never changed. Shares are cumulative, so the parts add up to what was taken.
- Held money given back to the customer is taken from it the same way, from a
  money-out line: a negative tax row and due of the date of the line take off
  what the deposit counted (GSTA 1985 s 25(1)(a)).
- Money recovered after a write-off is a credit of its own kind that names the
  write-off and takes back part of it, so the invoice is owed that much again.
  Where the write-off claimed tax, the recovered share of it, rounded to the
  nearest cent, is a due of the day of the recovery, shown as a debit
  adjustment.
- Codes, rates by date, rounding and periods are the country module's. General
  code stores what the module returns as strings and amounts, and never
  recomputes an amount that is stored.
- What a tax code made of an amount is a tax row, with net, tax and gross as
  booked and in the home currency. What falls due, and when, is a tax due, tied
  to a posting: it counts when that posting is booked. A reversal adds the same
  dues negated. A sale and a purchase are both positive, and a refund of either
  is negative.
- Tax rows are made by a coded bank line, a document and a line of a journal by
  hand. A journal's tax falls due on its date, whatever the basis.
- Accounts that serve a purpose are named by a role on the account, not by code
  or name. A role can move only while the account holding it has no postings.

## Consequences

A second country is a module and needs no change to these tables. A new setting
starts after the latest one, and may start in the past: a wrong `tax set` is
repaired by a later setting, and a wrong first date cannot be moved earlier
once tax is booked or a return is recorded.
A setting must also not start on or before a date that has live tax, with one
exception. A change of the filing periods that the tax office makes from the day
of registration restates that start day while no return is recorded and the
books are not closed: tax already booked is then counted in the new periods, and
no entry changes. A restated day is a further row for the same day; the latest
one counts and the earlier ones are kept.
