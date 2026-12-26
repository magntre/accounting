# Journals

A journal is an entry made by hand, for year-end entries and residues. It is in
the home currency, is dated after the opening entry if there is one, its debits
equal its credits, and each of 2 to 50 lines names an account by `code`. Bank
accounts, the opening balances account and accounts that move only with
documents are refused. A line may name an account with the role `tax` or
`gateway_clearing`.

A line may carry a GST code in `tax`, with `reason` where the code asks for one,
when the business is registered on the journal date. The codes are those of
`tax show`, as for a bank line. The line's amount then includes
GST: the tax is booked on the account with the role `tax` and the rest on the
line's account. A sale code on a debit, or a purchase code on a credit, takes
tax back. A line with a purchase code and tax says `supplyInfo`, `held` or
`not_held`; tax marked `not_held` is not claimed, and to claim it later the
journal is undone and booked again under a new id: the old id still names the
journal that was undone. The tax is in the GST return of the journal date, on
either basis, in the boxes of its code and not in box 9, and undoing the journal
takes it out again. An account
with the role `tax` or `gateway_clearing` takes only the code `outside`. A line
without a code is in no GST return.

How GST on a journal is treated is to be confirmed by Inland Revenue.

```sh
accounting journal book --tenant T < journal.json
accounting journal book --tenant T --book --by NAME < journal.json
```

The first shows the journal and writes nothing. The file is JSON:

```json
{
  "id": "1b4e28ba-2fa1-4d2b-883f-0016d3cca427",
  "date": "2026-03-31",
  "reason": "Year end accrual",
  "lines": [
    { "account": "400", "side": "debit", "amount": "115.00", "tax": "standard_purchase", "supplyInfo": "held" },
    { "account": "820", "side": "credit", "amount": "115.00" }
  ]
}
```

`id` is a new UUID, `date` is in the books' time zone and `reason` is 1 to 200
characters on one line. An `amount` is a positive number as text, with at most
the currency's decimals. Who wrote a journal, when and why are kept with it.

A journal is booked as `acc:journal/{id}` and sent at once; what the ledger did
not take stays `pending` for `outbox deliver`. An `id` names one journal for
good: the same content, its lines in the same order, books nothing more, so a
command that did not finish can be run again; other content is refused. One the ledger refused is booked anew
under a new `id`. A booked journal is undone with
`reverse --posting acc:journal/{id}`, which books the opposite entry on the same
date.

In the browser, `GET /api/journals` lists them for who may read the books,
newest date first, 100 to a page; `before` takes the `next` of the page before.
Each has the `state` that `outbox list` shows, `refusal` with the ledger's
reason, and `undo` with the state of its reversal or null.

`POST /api/journals` books one, sent as the same JSON with the same rule for its
`id`, and `POST
/api/journals/{id}/undo` undoes a booked one. Both need the session unlocked
with an authenticator code, and are refused with `locked` until then. With
`dryRun=true` the first writes nothing and answers the date and the tax of each
line that has a GST code, the line counted from 1 as `row`. The tax is positive
for a sale code on a credit and a purchase code on a debit, and negative where
it takes tax back.
