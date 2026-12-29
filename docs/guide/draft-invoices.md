# Draft invoices

You can start an invoice to a customer by hand and keep it as a draft. A draft
is not in your books: nothing is owed to you for it and it is not in any report
or GST return. **An invoice cannot yet be printed here**, so do not send a
customer anything from it, and do not approve one you still have to send.

Invoices from your billing system are not drafts and are not listed here. For
one the books could not take, see [Held invoices](held-invoices.md).

## Writing an invoice

1. Choose **Sales**, then **Invoices**, then **New invoice**.
2. Write the customer. As you write, the names you know are offered.
3. Check the dates. The invoice date is today and the due date 14 days after it,
   or as many as you set in [Your invoices](your-invoices.md). You can change
   both.
4. A **Reference**, such as the customer's order number, is for the customer:
   it is to be printed on the invoice. A **Note** is for you only and is never
   printed.
5. For each line write what you sold and check the account: a new line starts
   with your sales account, and the income accounts come first. If the books
   have GST, choose the GST code. Write the amount in the invoice's currency,
   GST included if there is any. **Add a line** for more than one.
6. Choose **Save draft**.

You only see **New invoice** if your role lets you write invoices.

## An invoice in US dollars or euros

Choose the **Currency** on the form and write the amounts in it. Your customer
owes you that currency. The books keep the sale and the GST in your books'
currency, at the exchange rate of the invoice date, or the latest of the four
days before it. Add a missing rate under [exchange rates](exchange-rates.md).
The approval page shows the rate and its day, and says what your
customer owes and what the books count it as. What your customer pays later is
counted at what arrives, and the difference is an exchange gain or loss; the
GST does not change.

If your customer paid you anything before the invoice date, give the day the
first of it came under **Money received before this date, first on**. The rate
and the GST then go by that day, and the bank line can be matched to the
invoice. Without it the bank line is refused: void the invoice if nothing else
is on it, or [credit](credit-notes.md) it in full, and enter it again with the
day.

When the due date is more than 93 days after the invoice date, the form says
that the sale may come under the financial arrangements rules for income tax,
unless the work is done within 93 days. That is our reading of the law, not
advice. Accounting does not work those rules out. Ask Inland Revenue or a tax
adviser.

## Changing and discarding

**Drafts** on the Invoices page lists them. Choose one to change it, then
**Save changes**. **Discard draft** removes it after asking; it cannot be
brought back.

## Approving

1. Open the saved draft and choose **Approve…**, beside **Save changes**.
2. Read what will happen: the number the invoice gets (the next free one), what is booked (what the
   customer owes, the sales and the GST), the date and the customer. A customer
   you have not used before is added to your contacts. The books give the number;
   you cannot give your own. If you have already sent this invoice under another
   number, go back and write that number in **Reference**.
If you are registered for GST and the invoice is more than $1,000, it shows
your customer's address or email. When your books have neither, the page asks:
type **Customer's email** or **Or their address**, choose **Continue**, and
approving saves it on the customer under Contacts. For a customer another
system sends to the books, add it in that system.

3. Choose **Approve**. When the books are closed on the invoice's date, the
   button also names the day it is booked on instead. When the GST return for
   the invoice's date is recorded as filed, the page says that it does not
   change: the invoice's GST counts when your customer pays.

The invoice is then owed to you and in your reports. Its GST goes into the
return for the period in which your customer pays. When the money arrives, the
[bank line pays it](paying-invoices-and-bills.md), in full or in part, and a
[credit note](credit-notes.md) takes back what you no longer charge. If the books refuse its
entry, the invoice's page says so. It cannot be changed. If something is
missing, the page says what, and **Change it** takes you back to the draft. A
zero-rated line also says why, under **Why it is zero-rated**: exported goods,
a service to a non-resident, the sale of a going concern, or land. It cannot be
approved without. You only see **Approve…** if your role lets you approve
invoices.

## Voiding an approved invoice

An approved invoice can be voided while nothing is paid on it. It is not removed.

1. Open the invoice and choose **Void this invoice**, below **About this
   invoice**.
2. Under **Why is it void?**, write the reason. It is kept with the invoice.
3. Choose **Void this invoice**.

The invoice is then no longer owed to you. It leaves **Open** and **Settled** and
shows as **Void** under **All**, so its number is accounted for. Its reversal
is booked on the invoice's date, or on the first open day, which the
button then names, when the books are closed on that date. Its number is not used again. It cannot
be undone. You only see the button if your role lets you void invoices.

- If your customer already has the invoice, write a
  [credit note](credit-notes.md) instead.
- An invoice with a payment on it cannot be voided. Take the payment back first
  (**Take back** beside it).
- An invoice with a credit note on it cannot be voided.
- An invoice from your billing system, or one loaded with your opening balances,
  is not voided here.
- Closed books and a reversal the ledger does not take are handled as
  [for a bill](draft-bills.md#voiding-an-approved-bill).
