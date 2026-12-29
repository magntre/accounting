# Paying invoices and bills from a bank line

When money arrives for an invoice, or you pay a bill, the bank line pays that
invoice or bill instead of going straight to an income or expense account.

1. Open **Bank**, then **Lines to code**, and choose the line.
2. If one invoice or bill fits the amount, the page says so.
3. In **Account, invoice or bill**, type its number and pick it. You can
   type the customer's or supplier's name instead if only one of their invoices
   or bills is open.
4. Press **Show what will be booked**, then **Book**.

One payment for several invoices or bills is [split](coding-bank-lines.md) into one part
for each. A part payment is fine: if the bank line is less than what is owing,
code it as it is and the rest stays owing. If it is more, split it.

## A bill paid another way

A bill you paid from your own money or with a card is not on a bank line. Open
the bill under **Purchases**, then **Bills**, and press **Paid another way**.

1. In **From which account?**, pick an equity or liability account from your
   chart. If you paid it yourself, in cash or with your own card, that is the
   account for your own money in the business, such as owner's funds or a
   director's loan. A bank account is not offered.
2. Give the day it was paid, not after today, and the amount. The amount starts
   as what is still owed; a smaller one leaves the rest owing.
3. Check **What will be booked**, then press **Record the payment**. When the
   payment also counts GST, it is listed under the table. The button is greyed
   while the table is being worked out.

The payment is listed on the bill as **Paid another way**. **Take back** beside it
undoes it: the bill is owed again and the books get a reversing entry. It cannot
be done while GST the payment counts is written off or adjusted by a credit note;
where that leaves nothing to take back, the page says so. If the day is in a
closed period, the page offers the first open day instead and the button says so. When the button changes to a later day after you pressed it,
the cursor moves to **Cancel** or **Keep it**, so pressing Enter again books
nothing.

A payment, or its reversal, may take a moment to reach the ledger. The page says
so and looks again by itself for about half a minute; after that, load it again.
**Take back** appears once the payment is in the books. A payment being taken
back stays counted until the ledger has the reversal.

A bill in another currency than your books cannot be paid this way. Pay it from
a bank line.

When the supplier owes you money on another bill, the bill also offers **Use it
on this bill**: [a set-off](credit-notes.md#a-suppliers-credit-note), which touches no money account.

## A tax invoice that arrives later

GST on a bill stays out of your returns while you do not hold its tax invoice
(the law calls what it shows "supply information"). When you get it, open the
bill, choose **I have the tax invoice for this bill**, give the day you got it and
choose **Record it**. Attaching the file does not record it. If it was recorded
by mistake, choose **I do not have the tax invoice for this bill**, then **Set to
not held**. That is offered while no recorded return holds the GST. Both are under
**About this bill**, beside **Tax invoice**. The row stays there afterwards, with
the day you got it where you gave one after entering the bill.

The GST is claimed in the return that holds the later of that day and the
payment. If that return is already recorded as filed, the GST goes into a later
one, marked **Late**. Where you paid more than two years before the return, or
the bill is that old, the page first
[asks why](gst-return.md#more-than-two-years-old).

## GST you will not claim

If you will never get the tax invoice, open the bill. Under the payment or credit
note that shows the GST, choose **Write off GST**, say why, and confirm. The GST
is added to the cost in the line's account, dated today, and leaves your returns.

**Undo write-off** reverses it, and the GST can be claimed once the tax invoice
is recorded. If you get the tax invoice after all, undo the write-off first.
While a write-off stands, its payment or coding cannot be taken back. It stands
until the ledger has taken its undo.

The bill says when a write-off, or its undo, is still on its way to the ledger.
If the ledger did not take a write-off, the bill says so with the reason, and the
GST is not written off.

The books may take a moment to confirm a write-off or its undo. The page says
so and looks again by itself for about half a minute; after that, load it again.

Only an owner can write off GST. It cannot be done once a return recorded as
filed holds the GST: that needs an amendment.

## The files of a bill or an invoice

**Attach a file** on a draft bill, a bill or an invoice adds a PDF, JPEG or PNG
of at most 20 MB: the supplier's own invoice, a receipt or a photo of one. With
no file yet, it stands at the top of the page.

A page with files shows them beside the details, or after them on a narrow
screen. A picture or a PDF is shown on the page, with its name and a link that
downloads it. A browser that cannot show a PDF inside a page, or has that turned
off, says to download it to read it. With several files, pick the one to look at
under "File shown".
**Remove this file** takes the file shown off the page, after asking; the books
keep the file.

"Hide file", or "Hide files" when there are several, closes the panel, and the
page remembers that for you in this browser until you press "Show file" or
"Show files". Attaching a file opens the panel for that page.

A photo is kept as it is, with anything it says about where it was taken.

## What is still owed

**Sales**, then **Invoices**, lists the sales invoices still owed, and
**Purchases**, then **Bills**, the bills still to pay. **Settled** and **All** show
the others, and the search box finds one by its number or by the customer's or
supplier's name among those shown. Choose one to open its page: what is still
owed, its lines, the payments made against it and the rest of what is known
about it. The way back returns to the list as you left it. A payment from a bank
line links to that line among the bank account's lines, where it is marked. When
newer lines are not shown with it, **Show the newest lines** brings them back.
**History** on the same page lists what happened to it, oldest first: when, what
and who did it.

New ones are made under **Sales** and **Purchases**: see
[draft invoices](draft-invoices.md) and [draft bills](draft-bills.md). Those
unpaid on your opening date are added under
[Unpaid invoices and bills](opening-balances.md#invoices-and-bills-not-paid-at-the-start),
and a bank line can pay them. Sales invoices sent in by another system are listed
too, but are paid through that system, not from a bank line.
