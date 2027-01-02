# Coding bank lines

**Coding** a bank line means saying what the money was for: which account in
your chart it belongs to, and how GST applies. Until a line is coded it is not
in your reports or your GST return.

[Bring in a bank file](bank-files.md) first. The **Take in a bank file** link at
the top of **Lines to code** leads there.

## Code a line

1. Open **Bank**, then **Lines to code**.
2. Choose a line. When the last two lines on this bank account that read the
   same, dates and long numbers aside, were coded the same way, the account and
   GST code are filled in already, as far as they can still be used, and the
   page says from which line. Change what differs. A line that fits an open
   invoice or bill is left empty, so that you pick the invoice or bill. Nothing
   is booked until you press **Book**. Otherwise, when an earlier line differs
   only in month names and in pieces with digits, and at least two other words
   are left, a button such as **Code it as on 3 Oct: Coast Power OCT, 520 Power**
   fills in the form from it, if that line went to one account. If it was split
   in two, the button names both accounts with their shares, such as **70% 520
   Power, 30% 880 Drawings**, and fills in both parts with the same shares of
   this line. The button does not answer whether you hold the tax invoice. A
   line that paid an invoice or bill, or was in another currency, is not offered.
   When that button, a match or a transfer is the only thing offered on a line,
   the line opens with it ready for **Enter**, which fills the form and books
   nothing.
3. In **Account, invoice or bill**, type an account's code or name, such as `500` or
   `Rent`, and pick it. When one open invoice or bill fits the line, a button
   such as **Match this bill** or **Match this invoice** picks it for you. An
   invoice or bill fits by the amount left on it or by its number in the line.
   Where the line has both the amount and the number or the name, that one is
   chosen over the others, though a name alone does not choose while the line
   has the number of one with another amount. Where two are left that nothing
   tells apart, each has a button that names it.
4. If you are registered for GST, choose the **GST code**. When you have coded
   a line to that account before, with money going the same way, the page fills
   in the GST code you used then and
   says on which line, so check it. It does not answer whether you hold the
   tax invoice: that is about this purchase.
   For an account you have not coded a bank line to, the page fills in the
   usual code where the kind of account settles it, and says **Usual for**
   that kind: wages and salaries, drawings and Inland Revenue tax are
   **Outside GST**, and interest and dividends are **Exempt**. Nothing is
   filled in for sales or expenses, for money coming in on a wages account,
   or for an account you added whose report line is only the one its name
   suggested.
5. If you want it kept with the line, type who was paid or who paid in **Paid
   to** or **Received from**, and a note. Both can be left empty. A name your
   contacts do not have is added to them when you book. The page fills in the
   name from the invoice or bill you pick, or else from an earlier line that
   reads the same, so check it. A name you type yourself stays.
6. Press **Show what will be booked**. Read the two sides of the entry.
7. Press **Book**. The next line to code opens: the one below, or, when there is
   none below, the nearest one above. Above the list, one line says what you
   just did, such as **Booked: Harbour Hardware, 46.00, to 6200 Repairs.** It
   reads **Being booked** until the ledger has the entry, and **Not booked** if
   the ledger refuses it. The name on it opens that line again. The next line
   you book takes its place, and it is gone when you leave the page.

What you type on a line is kept while you close it, open another line or read
the list again. It is not saved: booking the line, or going to another page,
drops it. A closed line you have typed on says **Started, not booked**.

Open a coded line to read what was booked, with its name and note.

With a bank feed, the list marks a line the bank has withdrawn as **Gone at the
bank**, and a coded line whose amount or date the bank has changed since as
**Changed at the bank**. What was booked stays as it is. Open such a line to
read what you can do:

- Changed: it says what the amount and date were when it was coded. If the books
  should follow, take the coding back and code the line again. The new coding
  takes the bank's amount and date as they are now.
- Gone and coded: if the money did not move, take the coding back. It cannot
  then be coded again, so leave the coding if the money did move.
- Gone and never coded: there is nothing to do.

In closed books both work the same, except that what is taken back and what is
coded again are booked on an open day, as the screen says before you agree. The
closed period stays as it is.

When the books are closed for the date of the line, **Show what will be booked**
says so, and the button reads **Book on** with the first day that is open. The
line keeps its date, and reports up to the day before stay as they are. The page
says more about [a date the books are closed for](journals.md#a-date-the-books-are-closed-for).

## An invoice your billing system sent

A bank line does not pay an invoice that a billing system sent here: it is paid
through that system's clearing account. When the line or what you type under
**Account, invoice or bill** holds such an invoice's number, or the line is exactly
its amount and no invoice or bill fits, the page says so. A line in EUR or USD only
names invoices in its own currency. On a line that is not
split and pays no invoice or bill, it offers that account with a button.
Coding the money there, not as a sale, keeps the sale from being counted twice.

Money out that holds such an invoice's number, on a line or in that field, is
taken for its refund. The page asks you to [record the refund on the
invoice](credit-notes.md#money-paid-back-through-a-payment-gateway) and then to
code the line to the same clearing account, and links to the invoice. It books
nothing by itself. Once a refund of the line's amount is recorded on the invoice,
the page says so and, if the line is that refund, only asks you to code it to the
account the refund came out of.

## GST codes

| GST code | For |
|---|---|
| Sale with GST | What you sold and charged GST on |
| Purchase with GST | What you bought that had GST in the price |
| Zero-rated sale | A sale with GST at zero, such as exported goods. Choose the **Reason** |
| Zero-rated purchase | A purchase with GST at zero |
| Exempt | Something GST does not apply to, such as interest or a bank's own fees |
| Outside GST | Money that is not a sale or a purchase, such as your own money put in, and a purchase from overseas with no GST charged, such as an app |
| GST on imported goods | GST paid at the border |

A purchase from overseas is still an expense on the account you choose, though
it is **Outside GST**. These books do not add GST to a service from overseas:
[GST return](gst-return.md) says when you have to add it yourself. **GST on
imported goods** is only for goods that Customs charged GST on.

A bank's fees are **Exempt**: Inland Revenue lists bank fees and interest among
the financial services that are
[exempt supplies](https://www.ird.govt.nz/gst/charging-gst/exempt-supplies). A
charge for something else, such as for taking card payments, can have GST in it:
look at the invoice for it.

Which code is right for a payment is a tax question. The software does not
decide it for you; see [Inland Revenue](https://www.ird.govt.nz/gst) or ask your
accountant.

When money in is coded as a sale, the page reminds you that it may not be a new
one. It does so only while an invoice entered here is still owed, or when your
books have a payment gateway's clearing account.

For a purchase with GST you must also say whether you hold the **Tax invoice**:
**Held** or **Not held**. Its GST is not claimed while it is not held. When you
get it, open the line, choose **I have the tax invoice for this line**, give the
day you got it and choose **Record it**. If it was recorded by mistake, open the
line and choose **I do not have the tax invoice for this line**. A line coded
with it **Held** is taken back and coded again instead.

On money coming back to you with a purchase code, such as a supplier's refund,
the page asks instead **Did you claim the GST on this purchase?** Nothing is
chosen for you:

- **Yes**: the refund comes off boxes 11 and 12 of the
  [GST return](gst-return.md).
- **No, I never had its tax invoice**: for a purchase that is in these books and
  still waits for one. The refund is listed with the purchases that are in no
  box.

Bought before your books started here and GST never claimed? Choose **Outside
GST**.

## One payment for several things

Press **Split**, beside the amount, to divide a line into parts, and **Add a
part** for a third one and each one after it. Give each part its account, tax code and amount. Type each amount without a minus sign, whether the money came
in or went out. Use a minus only for a part that goes the other way, such as a
refund taken off a bill. The parts must add up to the line. The last part holds
what is left of it until you type a figure in that part. If the other parts come
to more than the line, the last part shows 0.00 and the page says by how much; a
minus figure is only ever one you type.

With two parts you can type a share in the first one instead, such as **70%**
for the business use of a phone, or type **70** and press **Use part 1 as a
share** under the parts, as a phone's number pad has no % key. A share is more than 0% and less than
100%. The amount is filled in from it, rounded to the cent, and the second part
takes the rest. Only the amounts are kept. A part
that pays an invoice or bill in another currency, or takes from a gateway money
it paid out in another currency, has amounts only.

## A refund for something from before your opening date

There is no invoice or bill for it here, so code the refund to an account.

- **You refund a customer from the bank:** choose the income account the sale
  went to, and **Sale with GST**, or the code the sale had. It takes the sale and
  its GST off the period of the refund.
- **The refund comes out of a gateway payout:** **Split** the payout. Give the
  gateway's clearing account, **Outside GST**, the payout plus the refund, and
  give the income account, **Sale with GST**, the refund with a minus. For a
  refund of 100.00 and a payout of 900.00, type 1000.00 and -100.00. An owner can
  instead write a [journal](journals.md): debit the income account with **Sale
  with GST**, and credit the gateway's clearing account with **Outside GST**.
- **A supplier refunds you:** choose the expense account the purchase went to,
  and **Purchase with GST**, or the code the purchase had. Then answer **Did you
  claim the GST on this purchase?**

A refund in US dollars or euros is valued at the exchange rate of the day of the
refund, not of the day of the sale or purchase.

## A line you do not want counted

Open the line, open **Leave this line out instead**, write why and press **Leave
out**. To undo that, untick **Only lines still to code**, open the line and press
**Put it back**.

## Money in another currency

The first time, the books need two accounts: one for money moving between
currencies and one for exchange gains and losses. Press **Add the accounts for
other currencies** where the page asks for them, when coding a bank line or
approving a bill or an invoice, or under Settings, Chart of accounts, in
**Accounts the books need**. Then carry on where you were.

If your chart already has an account whose name says it is meant for one of
these, the page offers it: press **Use** with its code and name, or **Add a new
one instead**. Nothing is chosen until you press. A note says when the offered
account already has entries. Where choosing it could not be changed afterwards,
the page asks first.

## Money between your own accounts

Money moved from one of your bank accounts to another, such as paying the
credit card from the everyday account, is not an expense and not income. In
**Account, invoice or bill** choose **To my other account** (for money in,
**From my other account**). There is no GST code to choose. Code each side from
its own account: nothing is booked twice.

The first time, the books need an account to hold the money while it is on the
way. Press **Add the account “Money moving between your accounts”** where the
page asks for it, or under Settings, Chart of accounts, in **Accounts the books
need**. When the page refuses a transfer for want of it, that button is ready
for **Enter**, which adds the account and shows what will be booked. Nothing is
booked until you press **Book**.

When one side is coded, the line in the other account says **This looks like the
other side of the transfer**. Press **Use this transfer**, then book it as usual.
Where a line of the other account was coded to something else, the page says so;
if that was this transfer, take that coding back and code it again as a
transfer.

A transfer with only one side coded for more than five days is listed above the
lines, under **Money on the way between your accounts**, with what to do about
it. Until both sides are coded, the balance sheet shows the money on the way.

### Between two accounts in the same foreign currency

Money moved from one US dollar account to another, or from one euro account to
another, is a transfer too, with these differences. Code the side the money left
first; the page refuses the side it arrived on until then, and says which
amount, account and days to look for. If that account's bank file is not in the
books yet, leave the arriving line until it is. Do not code it as income.

Nothing is gained or lost: the money keeps the value in New Zealand dollars it
was held at. If the bank took a fee, make the first part the amount that moved
and add the fee as a second part on an expense account, on whichever of the two
lines the bank took it from. If the page says the account does not hold that
much, its earlier money in is not all coded yet: code that, then come back. To
take back the side that left, take back the arriving side first.

Money that left in one amount and arrives in two or more is coded line by line:
each arriving line takes its share of the value, the last one what is left, and
the rest is listed as on the way until then. If another transfer of exactly that
amount is also waiting, the page takes that one: choose the other under the line.

### Between accounts in different currencies

Money moved between your New Zealand dollar account and a US dollar or euro one,
or between two of those, is booked once, from both its lines together. Take in
the bank files of both accounts first.

Open either line and choose **To my other account** (or **From my other
account**). The page lists the lines of the other account that could be the other
side, the likeliest first. Press the right one. You see
both amounts, the rate they make and what will be booked: press **Book**.

If the other side is not listed, it is not in yet. Leave the line as it is until
you have taken in the other account's file. Where there are many lines it could
be, the page lists only the likeliest: open the other side in its own account and
choose this line from there. A line that is coded already is not listed: take its
coding back first. Taking a conversion back, from either
line, frees both.

## A line that may be a repeat

This happens only with lines from a bank feed, not from files. A line **Held as a possible duplicate** is not counted until you decide. Open it
and press **Same as this** beside the line it repeats, or **It is a different
line**.

## If Book does not answer

If the page says it is not known whether the line was booked, press **Book**
again: a line is never booked twice.

## A line of a US dollar or euro account

Code it the same way. Type amounts in the account's currency. Your other accounts
are kept in NZ dollars, at the exchange rate of the line's date, or of the
latest of a few days before it when that date has none.

A line in the list can say **Dated before money already taken out of the
foreign currency account**. What it books in that account, money in or out, is
dated before money that had already left the account when you coded the line.
What was booked earlier keeps its value and is not worked out again. The words
go if that earlier payment is taken back or is not booked after all. They show
from the next time the list is loaded, and can show on a New Zealand dollar line
too, where its coding takes money from such an account.

[Add the rates](exchange-rates.md) you need. The books also need
[two accounts for other currencies](#money-in-another-currency).

**Show what will be booked** names the currency of each row and gives the
exchange rate used. The rows for the bank account are in its currency; the rows
for the accounts you chose are in NZ dollars, and a clearing account appears in
both. When money goes out, a row for
exchange gains and losses can appear: the money was worth more or less when it
came in than on the day you paid it.

- **Code money that came in before what was paid from it.** You cannot code a
  payment of more than the account holds on its date or any day after.
- If the page will not book the line, it says why and what to do. A payout from a
  gateway account is not refused for taking more than the account holds: the page
  warns that the account goes below zero.
- **Money sent to a payment gateway** from this account, to pay for a refund, say,
  is coded to the gateway's clearing account: the whole line, with no other part.
  It keeps the value this account holds it at. If the gateway account was below
  zero, a row for exchange gains and losses can appear. To undo it after it has
  covered a refund, first take the refund back.
- **A payout from a payment gateway** into this account is coded to the
  gateway's clearing account, for the full amount taken out of it. A fee kept
  from it is a second part with a minus amount.
- An invoice or a bill in the account's currency is paid from these lines as
  from any other. A row for exchange gains and losses can appear: the money is
  worth more or less than when the invoice or bill was booked.
  **Show what will be booked** then says the exchange gain or loss, for each
  invoice or bill, or once for the whole line.

## A gateway payout of US dollars or euros into your NZ dollar account

Open the line and choose the gateway's clearing account. Once the books hold US
dollars or euros there, the page asks **What did the gateway pay out?** Choose
the currency, then give:

- **Amount that arrived:** the NZ dollars on the line.
- **Taken out of the gateway:** all the US dollars or euros the payout took, the
  fee included.
- **Fee kept:** the fee in US dollars or euros, if the gateway kept one. Then
  choose the account for the fee and its GST code.

**Show what will be booked** shows the fee in NZ dollars, at the rate the payout
itself shows, and any exchange gain or loss against what the money in the gateway
account was booked at.

A refund that came out of the same payout is handled by where its sale is:

- **The invoice is in these books:** [record the refund on the
  invoice](credit-notes.md#money-paid-back-through-a-payment-gateway) and leave
  it out here. **Taken out of the gateway** is then what the payout took without
  the refund. Do not enter it here as well, or it is taken off twice.
- **There is no invoice here,** such as for a sale from before your opening date:
  **Split** the payout. In the first part, give under **Amount that arrived** the
  line plus the refund in NZ dollars, and include what was refunded under **Taken
  out of the gateway**. The second part is the income account the sale went to,
  with the GST code the sale had and the refund in NZ dollars as a minus amount.
  Work those out at the payout's own rate: the line, divided by the dollars or
  euros the gateway turned into it (what it took, less the fee and the refund),
  times the dollars or euros refunded.

Not built yet: sending NZ dollars into a US dollar or euro gateway account.

## An invoice or bill in US dollars or euros

When your NZ dollar account paid it, or received its payment, choose it under
**Account, invoice or bill**: it is listed with what is open in its own currency.
Then give two figures: the NZ dollars that left or reached your account, and in
**Pays in USD** or **Pays in EUR** how much of the invoice or bill that paid.
It starts as all that is open, so change it for a part payment.

**Show what will be booked** says both amounts, the exchange rate that follows
from them, and the exchange gain or loss against the value the invoice or bill
was booked at. Check the rate before you book: a wrong figure shows there.

## Put a file on a line

Open a line and choose **Attach a file**: a receipt, an invoice or a photo of
one, as a PDF, JPEG or PNG of at most 20 MB. It works on a line that is coded
or not, and the file stays on the line when a coding is taken back. The file
shows beside the line, or under it on a narrow screen, so you can read the
receipt while you code; **Hide file** closes it. Where your browser cannot
show a file, as with a PDF in some phone browsers, it is only listed, with
nothing to hide. Choose the file's name to download it, or **Remove this
file** to take it off the line; the books keep the file. Right after removing
it you can choose **Keep it as a waiting receipt**: it becomes a new draft
with that file and nothing written on it, ready for another line. It is
refused when the file is already on a draft with something written on it, or
on another record.

A photo is kept as it is, with anything it says about where it was taken.

If you added the receipt earlier, under **Add receipts or bills**, open a line
with no file yet and choose **Use a waiting receipt**. It lists the draft bills
that have one file and nothing written on them, with the file's name and the day
it was added. Those added within three days of the line's date come first.
Choose one to look at it; nothing changes yet. **Use this one** puts its file on
the line and discards the draft. By keyboard, the arrow keys move through the
list, Enter shows a receipt and Enter again uses it. You see this if your role
lets you change drafts and files on lines.
