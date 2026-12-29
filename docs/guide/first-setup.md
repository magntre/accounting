# First setup

Some of the setup is done on the server, and the rest you do in your browser.
The software is not released yet.

## What the person running the server does

Ask them to:

1. Set up the books of your business. Tell them the business name and your
   balance date, which is the last day of your financial year, and ask them to
   enter both. If they leave the balance date out, 31 March is used.
2. Add you as a user. This gives them a one-time code for your first
   [sign-in](signing-in.md).

The commands they use are in the [operator guide](../operator/commands.md).

## What you do

After signing in, open **Overview**, then **Summary**. Until set-up is complete it
lists your first steps at the top and shows which are done:

1. [Set up your chart of accounts](chart-of-accounts.md): start with the
   ready-made one, or import yours.
2. [Say whether you are registered for GST](#gst-registration).
3. [Enter opening balances](opening-balances.md).
4. Add a bank account, under **Bank**, then **Bank accounts**.

When all four are done, the list goes away.

Below it the Summary has these parts, side by side on a wide window:

- **What waits** counts what needs you: a GST return that has ended, bank lines to
  code, held bank lines and invoices, draft bills to approve, refused
  bookings and pay runs not yet booked. A late return is marked **Late**. A kind
  with nothing waiting is not listed. Draft bills are counted only for someone who
  may approve them. **Refused bookings** opens a list saying why each was
  refused and what to do. A refused journal or credit note has **Book it again**
  there: it is booked with the same content, on the first open day when its own
  day is closed, and its line goes. If you have entered it yourself already, use
  **Mark as dealt with** and write where, so that it is not booked twice. A
  journal is booked again only while journals are unlocked. An invoice you typed
  and approved has **Book it again** only: it keeps its number, and nothing is
  owed on it until it is in your books.
  A line named **GST return** and its period is the rounding entry of a return
  you recorded: it has **Book it again**.
  A refused bill has **Book it again** there and on the bill's own page. If it
  should not be in your books, void it, and its line goes.
  A refused **Paid another way**, refund, set-off, amount added to your opening
  balances or move of GST has **Mark as dealt with** only. Record it again if it
  is still missing, then mark the line and write where it is now. It stays listed
  until you do: a later one is not taken to replace it.
  A refused payment from the system that sends your invoices has
  **Try to book it** once its invoice is in your books. It is refused when the
  invoice no longer owes that much, and only then has **Mark as dealt with**.
  A pay run whose day was closed when it reached your books has **Book it
  again**: the pay was made, so it is booked on the first open day, its pay date
  kept with it. It has no **Mark as dealt with**: a later correction from your
  payroll system would book it a second time beside what you entered.
  The GST return row opens the period it names, and the held bank lines row opens
  the list at the newest held line.
- **In the bank** gives each bank account's balance in your books and, where a
  bank feed gives one, the balance at the bank and its date.
- **Owed to you** and **Owed by you** give what is still to be paid on your open
  invoices and on your open bills, for each currency, and how much of it is past
  its due date. A credit still to be given back comes off the total and is never counted as overdue.
- **Profit and loss** gives sales and net profit for the period the profit and loss opens
  with. It needs the balance date of your books.

**Arrange this page**, at the top, lets you hide a part, move it up or down, and
put it in the left or right column. Profit and loss always takes the full width. **Save**
keeps the arrangement for you in these books; other people keep theirs. **Use the
usual page** goes back to how it was. On a narrow window the parts stand one under
another.

The top of every page shows the name of your business, once the person running
the server has recorded it.

Under **Settings**, **Your business**, an owner can change that name and the
balance date. Inland Revenue has to approve a balance date other than 31 March,
and any change of it. While nothing is booked you may choose a date before the
approval comes: ask for it before you file with that date.

## GST registration

This only records it here. Registering is done with Inland Revenue.

Open **Settings**, then **GST**. If you are not registered, press **Not
registered for GST**. You can still record a registration there later.

If you are registered, press **Registered for GST…** and give the date your
registration started, how often you file and, for periods of two or six months, a
month a period ends in. The periods have to end on your balance date. This version
handles the payments basis only, which means GST counts when money is paid.
If you are registered and do not say so, GST is missing from every return.

Give the real date, even if it is years ago. An invoice or bill dated before it
takes no GST, so GST on one still unpaid would reach no return, and the date
cannot be moved earlier afterwards. Periods you filed before these books are then
recorded at [Returns filed in your old
system](gst-return.md#returns-filed-in-your-old-system).

Record this before you code bank lines or enter journals. What was in the books
before carries no GST and stays so: [take a coded line back](undoing-coding.md)
and code it again to count its GST.

The books keep GST on unpaid invoices and bills on an account of its own. If your
chart already has one, choose it first on **Settings**, then **Chart of
accounts**, under **Accounts the books need**. Otherwise the account `GSTUNPAID`
is added.

If you saved the wrong answer, press **Take back the registration…** and record
it again. This is possible until GST is booked or a return is recorded, filed
elsewhere included: take those back first, on the
[GST return](gst-return.md#returns-filed-in-your-old-system) page. After that the
start stays.

## Change how often you file

Ask Inland Revenue first. When they have confirmed the change, press **Change how
often you file…**, choose the new periods and the period they start after, and
tick **Inland Revenue has confirmed this change.** A period with a filed return,
booked GST or closed books stays as it is.

While no return is recorded and the books are not closed, you can also choose
**From the day you registered**. Inland Revenue does this only if you asked
within 35 days after the month you registered in (by 20 January if that was
November). GST already booked is then counted in the new periods.

A change from a later period can be taken back until GST is booked, a return is
recorded or the books are closed from the day it starts.

Say there, too, which account in your chart holds GST.

If invoices or bills are still unpaid on your opening date, [enter
them](opening-balances.md#invoices-and-bills-not-paid-at-the-start) once you have
entered the opening balances, so that a bank line can later pay them.
