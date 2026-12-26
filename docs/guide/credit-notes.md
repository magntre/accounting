# Credit notes

A credit note takes back part or all of a sales invoice: goods returned, a price
reduced, a charge made by mistake. The invoice stays as it was, and the credit
note is booked beside it.

An invoice that is wrong: enter a credit note, or correct it where it was made.

There is no screen for this yet. It is entered through the API, by a signed-in
user who is an owner of the books (permission `sales.credits.write`), with
`POST /api/sales/invoices/{id}/credits`:

```json
{
  "id": "6f1c0f2e-9d5e-4f0f-8a57-1f2f0b7a1c11",
  "number": "CN-1",
  "date": "2026-07-10",
  "reason": "Two chairs returned",
  "lines": [{ "line": 1, "gross": "23000" }]
}
```

- Send it as `application/json`.
- `id` is a UUID you choose, in lower case. If you get no answer, send the same credit note
  again with the same `id`, which changes nothing. A new `id` is a new credit
  note. If one is shown as not booked, send it again with a new `id` and the
  same `number`. If that is refused as `credit_number` or `credit_amount`, the ledger may hold an entry for
  the first one, which still counts: ask the person who runs the server to compare
  the books.
- `line` is the line of the invoice, counted from 1 in the order
  `GET /api/sales/invoices/{id}` lists its lines, and `gross` the amount
  taken off it with GST, in cents.
- `gross` is written as text, digits only, such as `"23000"`, with at most
  15 digits and no leading zero. There are at most 1000 lines, and the whole
  request is at most 16 KiB unless your server allows more.
- `number` is 1 to 50 characters and `reason` 1 to 500.
- `date` is not before the invoice, is after your opening date and is not after
  today in the time zone of your books.

The GST of a credit note is its line's share. The amount the invoice still owes
drops by the credit, in **Invoices**, in Lines to code and in the report of what
is owed from the date of the credit note.

The answer is the invoice with its credit notes in `credits`: `id`, `number`,
`date`, `reason`, `amount` with GST, its `tax`, and `booked`, which is `pending`
until the ledger has taken it, then `booked`, or `not_booked` when the ledger
did not take it as sent. Either the ledger refused it, which frees its number and
its amount, or it already holds another entry for it. In the second case the
credit note is not taken off what the invoice owes, but keeps its number and
still counts against what can be credited, so a refusal can give less than is
shown as owing. A pending credit note already counts against what is owed.

A refusal says why in `details`. `credit_amount` gives in `value` the most
that can be credited now, in cents, with `row` the line when one line's amount
was refused. That most can be less than the line holds, because of what is
still owed on the whole invoice. The other codes are `credit_lines`, a line
that is missing, repeated or not on the invoice; `not-built`, a foreign
currency; `credit_date`, a date that does not fit; `credit_number`, a number
another credit note already has, for this invoice or any other; `credit_exists`, an `id` used for another credit note; and
`no_role`, a chart where the person who runs the server has not yet set the
receivable or tax pending account.

The invoice list keeps the full total of a credited invoice. In the report of
what is owed, its total is less the credit notes dated up to that day. An open
item with a credit note cannot be removed (`item_credited`). A payment from the
system that sends your invoices that is more than what is left after the credit
is held for you to look at.

## What it does to the GST return

On the payments basis, nothing. GST is owed on money received, and a credit note
on money not yet received takes none back.

## Not built yet

- A credit of money already paid, which needs a refund or setting it off against
  another invoice.
- A credit note on a supplier's bill, or in a foreign currency.
- A credit note from the system that sends your invoices. An invoice that
  arrives with one is still held.
- Voiding a credit note. Check the amount before you send it.
