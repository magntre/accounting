# Reports

The reports are under **Reports** in the menu. Each can be printed with **Print**
and saved with **Download CSV**, which a spreadsheet can open.

| Report | What it tells you |
|---|---|
| Profit | Income less expenses between two dates |
| Balance sheet | What the business has and owes, on one day |
| Trial balance | Every account's balance on one day, debits against credits |
| Owed by age | Who owes you and whom you owe, by how late |

## Show one

1. Open the report.
2. Set **From** and **To**, or the single date, and press **Show**.

On **Profit** you can tick **Compare with a year earlier**, and on **Balance
sheet** you can tick **Compare with the last balance date**. Press **Show** again
after ticking.

In the first three reports, choose an account's name to see the entries behind
its figure.

## Money in other currencies

The balance sheet shows an account in another currency at the rate of its date,
on its usual line. **Unrealised exchange difference**, under equity, is what that
rate makes of the money compared with what it was booked at. Nothing is posted:
it moves with the rate until the money is paid out or exchanged.

The rate is the one the books keep for that day or the last few days
before it. If a currency has none, the sheet lists every other-currency balance
below, outside its totals, and shows what they were booked at on the exchange
clearing account. With a comparison, each date is taken on its own, and where
either holds money that cannot be converted, no change is shown. A sheet with
money in another currency may still change, even for a locked period, since a
rate can be added or corrected later. The downloaded file says which rate each
balance took.

## Check what is not in them

A line that is not [coded](coding-bank-lines.md) is in no report, and the reports
do not say how many there are. Look under **Bank**, then **Lines to code**,
first.

A report does say when bookings are still on their way or were refused. The CSV
says it in its **note** column, also when there is nothing else to list: the file
then has one row with only the note.

## Who was paid, in the downloaded entries

The downloaded entries of an account have a **contact** and a **line note**
column. They hold who was paid and the note kept with a coded line, and are empty
where none was given.
