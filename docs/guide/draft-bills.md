# Draft bills

A draft is a bill that someone, or a program that reads your bills, has started
but nobody has approved. It is not in your books: nothing is owed for it and it
is not in any report or GST return.

## Entering a bill

1. Choose **Purchases**, then **Bills**, then **New bill**.
2. Write the supplier, the number on the bill and its date. A bill with no
   number, such as some shop receipts, is entered without one and listed as
   **No number**. Where
   you pick it, its date names it, as in **Bill of 2 Jul with no number**, and a
   second one of the same date ends in **(2)**. A due date is not
   needed. As you write the supplier, the names you know are offered. For one
   with a bill already, a button fills in the account and GST code it used.
3. Choose the currency: your books' own, US dollars or euros.
4. For each line choose the account (the accounts for costs and assets come first
   in the list) and, if the books have GST, the GST code, and write the amount as
   it is on the bill, with any GST. **Add a line** for more than one. The total is
   shown as you write.
5. Choose **Save and look at it**, or **Save draft** if your role does not let you
   approve bills.

This saves a draft and shows it, where you can attach the file of the bill. You
only see **New bill** if your role lets you change drafts.

You can save it with only part of the bill written down. The form says what it
still needs before it can be approved.

For a bill in US dollars or euros, choose **Purchase with GST** only if the bill
charges New Zealand GST.

## Adding receipts or bills from files

1. Choose **Purchases**, then **Bills**, then **Add receipts or bills**.
2. Choose **Choose files** and pick the PDF, JPEG or PNG files. You can pick
   several, or on a computer drop them on the page. Each one becomes a draft
   bill with the file attached, and nothing else written on it. Stay on the page
   until they are all added: it asks before you leave.
3. When the books already hold a file that is on something else, the page says
   what it is on, if your role lets you see files. Choose **Remove the new draft** if it is the same one, or
   leave it.
4. Choose **Write them up**. The first one opens with its file beside the form.
   Write the bill and press Enter, or choose **Save and next receipt**; on the
   last one the button is **Save and finish**. **Skip this one** leaves a draft
   as it is, and **Stop writing up** brings you back. Files dropped on the page
   while you write are not added. If you have typed something that is not saved,
   it asks before going on without it, as it does when you leave any draft bill
   form. If you reload the page, every draft is still in **Drafts**, with what
   you had saved.
5. At the end the page says how many are ready to approve, with a link to
   Drafts.

## Looking at drafts

1. Choose **Purchases**, then **Bills**.
2. Choose **Drafts**.
3. If your role lets you see files, a draft with a file shows the file's name
   under the supplier, or the first file's name when it has several.
4. Choose the supplier's name to open a draft.

The draft page shows the lines, their total and what else has been filled in. A
draft can be unfinished, so the page says where something is missing.

## Changing a draft

Choose **Change it** on the draft page. The form opens with what the draft holds,
and any attached file stays beside it. **Save changes** brings you back to the
draft. You only see **Change it** if your role lets you change drafts.

If someone else, or a program, saved the draft while you had it open, the page
says so and shows what they saved. What you had typed is not saved over it.

## Approving a draft

Where a line has GST, say under **Tax invoice** whether you hold the
supplier's tax invoice. The page then shows **What will be booked**: the accounts
with their debits and credits, the booking and due dates, the supplier, the tax
and any exchange rate. Looking at it books nothing. If the bill cannot be
approved yet, it says why instead and **Approve** is off.

Look over the lines, then choose **Approve**. This books the bill, and you see
it. If the books cannot take it, the bill's page says so. You only see the
preview and the button if your role lets you approve bills.

If the draft cannot be approved, the page says why and nothing is booked. Choose
**Change it** to put it right.

If the same purchase seems to be in your books already, the page says what it
found, above the button. If it is a different purchase, choose **Approve**, write
why and choose **Approve anyway**.
What you write is kept with the draft.

### A bill in US dollars or euros

It is approved the same way. The books keep it in NZ dollars, at the exchange
rate of the bill date, or of the latest of a few days before it when that date
has none. [Add the rate](exchange-rates.md) if it is missing. Before the first bill,
ask the person who runs the server to set the account this needs ([operator
guide](../operator/bank-accounts-and-coding.md#exchange-rates)). A bill in another
foreign currency cannot be booked.

Pay it from a line of a [bank account in its
currency](coding-bank-lines.md#a-line-of-a-us-dollar-or-euro-account), or of your
[NZ dollar account](coding-bank-lines.md#an-invoice-or-bill-in-us-dollars-or-euros).

If the books are closed on the bill's date, the page says so before anything is
booked, and the button reads **Approve, booked on** the first open day. The bill
keeps its date; only the entry in the books is made on that day, and the bill's
page shows it as **Booked on**. When the GST return for the bill's date is
recorded as filed, the page also says that it does not change: the bill's GST
counts when the bill is paid. See [a date the
books are closed for](journals.md#a-date-the-books-are-closed-for).

## Discarding a draft

Choose **Discard draft**, then **Discard it**. It cannot be brought back. You
only see this button if your role lets you change drafts.

## Repeating bills

A repeating bill, such as rent, makes a draft bill once its date has come. Nothing
is booked until you approve the draft. In a shorter month a bill for the 31st is
dated on the last day.

1. Choose **Purchases**, then **Bills**.
2. Choose **Repeating**.

The list shows each one's supplier, how often it comes, its total and whether it
is stopped or has ended. A draft made from one says so on its page.

To stop one, choose **Stop**, then **Stop it**. No more drafts are made, not even
one that is due but not in **Drafts** yet. The server makes them about once an
hour, so look there first. Those already made stay. It cannot be started again.
You only see the button if your role lets you change drafts.

Discarding a draft made from a repeating bill does not stop it: the next one
still comes.

### Making one

Choose **New repeating bill** above the list, or, on an approved bill's page,
**Make this repeat**, which fills the form in from that bill. Check the dates
before saving: from a bill, the first date is the next one that is not past.

1. Write the supplier, how many months apart it comes, the first date and the day
   of the month. A last date is only for a bill that ends.
2. **Days to pay** sets each draft's due date. Leave it empty for none.
3. For each line choose the account and, if the books have GST, the GST code, and
   write the amount with its GST. **Add a line** for more than one.
4. Choose **Save**.

If the first date is past, the page first says how many drafts are due already.
**Save, and make** them puts them in **Drafts** within about an hour;
**Change the dates** goes back. No more than 60 can be made at once.

### Changing one

Choose **Change** in the list, edit, then **Save changes**. Drafts already made
stay as they were. What was due before the change is made as it was before it,
and moving the first date back makes no drafts for months already gone. If the
changed bill was due earlier this month and this month has no draft yet, one is
made within about an hour. A stopped one cannot be changed. One in a currency
other than your books' own, NZD, EUR or USD is changed by the person who runs the
server, with the [`bills` commands](../operator/commands.md).

## Adding a bill number later

An approved bill that was entered without a number can be given one, for example
when the supplier's invoice arrives after the receipt.

1. Open the bill and choose **Add the bill number**, under **About this bill**.
2. Write the number and choose **Add the number**.

A number is added once and cannot be changed, so check it against the paper. It
is refused if another bill of the supplier has it. Nothing is booked, and the
bill's history says who added it. You see the button only if your role lets you
approve bills. A voided bill takes no number.

## Voiding an approved bill

A bill that should not have been approved is voided. It is not removed.

1. Open the bill and choose **Void this bill**, below **About this bill**.
2. Under **Why is it void?**, write the reason. It is kept with the bill.
3. Choose **Void this bill**.

The bill is then no longer owed. It leaves **Open** and **Paid** and shows as
**Void** under **All**, with its reason on its page. Its reversal is booked on
the bill's date, or, for a bill that was booked on a later day because the books
were closed, on that day, which the page names. It cannot be undone: if the bill was right after all,
have it entered and approve it again. You only see the button if your role lets
you void bills.

- A bill with a payment on it cannot be voided. Take the payment back first (**Take back** beside it).
- A bill with a [supplier's credit note](credit-notes.md#a-suppliers-credit-note)
  on it cannot be voided.
- If the books are closed on the bill's date, nothing is voided yet. The page
  names the first open day, and **Void it, booked on** that day voids the bill
  and books the reversal then. The cursor moves to **Keep it**, so pressing
  Enter again voids nothing.
- If the ledger does not take the reversal, the bill's page says so. Choose
  **Book the reversal**. You find the bill again under **All**.
