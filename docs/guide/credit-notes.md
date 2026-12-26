# Credit notes

A credit note takes back part or all of a sales invoice: goods returned, a price
reduced, a charge made by mistake. The invoice stays as it was, and the credit
note is booked beside it.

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
- `id` is a UUID you choose. If you get no answer, send the same credit note
  again with the same `id`, which changes nothing. A new `id` is a new credit
  note. If one is shown as not booked, send it again with a new `id`.
- `line` is the line of the invoice, counted from 1, and `gross` the amount
  taken off it with GST, in cents.
- `gross` is written as text, digits only, such as `"23000"`, with at most
  15 digits and no leading zero. There are at most 1000 lines, and the whole
  request is at most 16 KiB unless your server allows more.
- `number` is up to 50 characters and `reason` up to 500.
- `date` is not before the invoice, is after your opening date and is not after
  today in the time zone of your books.

The GST of a credit note is its line's share. The amount the invoice still owes
drops by the credit, in **Invoices**, in Lines to code and in the report of what
is owed from the date of the credit note.

The answer is the invoice with its credit notes. A refusal says why in
`details`, where `value` is the most that can be credited, in cents, and `row`
the line:
`credit_amount` gives the most that can be credited, and the line when one line
is the limit, `credit_lines` a line that is missing, repeated or not on the
invoice, `not-built` a foreign currency, `credit_date` a date that does not fit, `credit_number` a number already used, `credit_exists` an `id` used
for another credit note, and `no_role` a chart where the person who runs the
server has not yet set the receivable or tax pending account.

The invoice list keeps the full total of a credited invoice. In the report of
what is owed, its total is less the credit notes dated up to that day. An open
item with a credit note cannot be removed (`item_credited`).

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
