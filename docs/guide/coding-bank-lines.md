# Coding bank lines

**Coding** a bank line means saying what the money was for: which account in
your chart it belongs to, and how GST applies. Until a line is coded it is not
in your reports or your GST return.

[Bring in a bank file](bank-files.md) first. The **Take in a bank file** link at
the top of **Lines to code** leads there.

## Code a line

1. Open **Bank**, then **Lines to code**.
2. Choose a line.
3. In **Account or document**, type an account's code or name, such as `500` or
   `Rent`, and pick it.
4. If you are registered for GST, choose the **Tax code**.
5. If you want it kept with the line, type who was paid or who paid in **Paid
   to** or **Received from**, and a note. Both can be left empty. A name your
   contacts do not have is added to them when you book. The page fills in the
   name from the invoice or bill you pick, or else from an earlier line that
   reads the same, so check it. A name you type yourself stays.
6. Press **Show what will be booked**. Read the two sides of the entry.
7. Press **Book**.

Open a coded line to read what was booked, with its name and note.

When the books are closed for the date of the line, **Show what will be booked**
says so, and the button reads **Book on** with the first day that is open. The
line keeps its date, and reports up to the day before stay as they are. The page
says more about [a date the books are closed for](journals.md#a-date-the-books-are-closed-for).

## Tax codes

| Tax code | For |
|---|---|
| Sale with GST | What you sold and charged GST on |
| Purchase with GST | What you bought that had GST in the price |
| Zero-rated sale | A sale with GST at zero, such as exported goods. Choose the **Reason** |
| Zero-rated purchase | A purchase with GST at zero |
| Exempt | Something GST does not apply to, such as interest |
| Outside GST | Money that is not a sale or a purchase, such as your own money put in |
| GST on imported goods | GST paid at the border |

Which code is right for a payment is a tax question. The software does not
decide it for you; see [Inland Revenue](https://www.ird.govt.nz/gst) or ask your
accountant.

For a purchase with GST you must also say whether you hold the **Tax invoice**:
**Held** or **Not held**. Its GST is not claimed while it is not held. When you
get it, open the line, choose **I have the tax invoice for this line**, give the
day you got it and choose **Record it**.

## One payment for several things

Press **Split** to divide a line into parts. Give each part its account, tax
code and amount. Type each amount without a minus sign, whether the money came
in or went out. Use a minus only for a part that goes the other way, such as a
refund taken off a bill. The parts must add up to the line.

## A line you do not want counted

Open the line, open **Leave this line out instead**, write why and press **Leave
out**. To undo that, untick **Only lines still to code**, open the line and press
**Put it back**.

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

Before the first one, ask the person who runs the server to add the rates and to
set the two accounts this needs ([operator
guide](../operator/bank-accounts-and-coding.md#lines-in-a-foreign-currency)).

**Show what will be booked** names the currency of each row and gives the
exchange rate used. The rows for the bank account are in its currency; the rows
for the accounts you chose are in NZ dollars, and a clearing account appears in
both. When money goes out, a row for
exchange gains and losses can appear: the money was worth more or less when it
came in than on the day you paid it.

- **Code money that came in before what was paid from it.** You cannot code a
  payment of more than the account holds on its date or any day after.
- If the page says **the books do not take this**, the word after it says why:

  | Word | What to do |
  |---|---|
  | `no_role` | The two accounts this needs are not set. Ask the person who runs the server |
  | `no_rate` | There is no exchange rate for that date. Ask the person who runs the server to add it |
  | `unsettled` | Money that came in has not reached the ledger. Ask the person who runs the server |
  | `overdrawn` | The account does not hold that much. The money that came into it has to be booked first. A payout from a gateway account is not refused for this: the page warns that the account goes below zero |
  | `not-built` | This cannot be done with these lines yet |
- **A payout from a payment gateway** into this account is coded to the
  gateway's clearing account, for the full amount taken out of it. A fee kept
  from it is a second part with a minus amount.
- A payout of US dollars or euros into your NZ dollar account cannot be coded in
  the browser yet, and its fee is not a second part: the person who runs the
  server codes it from the command line.
- An invoice or a bill in the account's currency is paid from these lines as
  from any other. A row for exchange gains and losses can appear: the money is
  worth more or less than when the invoice or bill was booked.
  **Show what will be booked** then says the exchange gain or loss, for each
  invoice or bill, or once for the whole line.

## An invoice or bill in US dollars or euros

When your NZ dollar account paid it, or received its payment, choose it under
**Account or document**: it is listed with what is open in its own currency.
Then give two figures: the NZ dollars that left or reached your account, and in
**Pays in USD** or **Pays in EUR** how much of the invoice or bill that paid.
It starts as all that is open, so change it for a part payment.

**Show what will be booked** says both amounts, the exchange rate that follows
from them, and the exchange gain or loss against the value the invoice or bill
was booked at. Check the rate before you book: a wrong figure shows there.

## Put a file on a line

Open a line and choose **Attach a file**: a receipt, an invoice or a photo of
one, as a PDF, JPEG or PNG of at most 20 MB. It works on a line that is coded or
not, and the file stays on the line when a coding is taken back. Choose the
file's name to download it, or **Remove** to take it off the line; the books
keep the file.

A photo is kept as it is, with anything it says about where it was taken.
