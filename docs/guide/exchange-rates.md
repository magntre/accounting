# Exchange rates

A bill in US dollars or euros is booked in your own currency, at the rate of the
bill date, or of the latest of the four days before it. Rates are not fetched
from anywhere: you add them.

Go to **Settings**, then **Exchange rates**. Choose the currency to see its rates,
newest first. Only an owner sees this page.

## Adding a rate

Write the day, the rate, which way round it is written and where you got it, then
press **Add rate**. Write the number as it is printed: you do not need to turn it
round yourself.

- A rate far outside what the currency has been worth is refused. Check which way
  round it is written.
- A rate a big step from the one before it is not added until you press
  **It is right: add it**.
- A second rate for a day is used from then on. What was already booked does not
  change, but a report that values foreign money at that day's rate shows new
  figures.

When something cannot be done because a rate is missing, an owner gets a link
under the message that brings them here. You see it when approving a draft bill, coding or
confirming a bank line, and on the currency position and compare pages, with the
currency filled in and the day where it is known. A held invoice links here too:
the books cannot say which currency it lacks.

## Loading many rates from a file

Open **Load rates from a file** and choose a CSV file with a date, a currency and
a rate on each row, under a row of headings. If the headings differ, say which
columns to read and how the dates are written. The file may hold both
currencies.

**Say which way round the rates are read.** The page shows the first row both
ways, for example `1 USD = 1.6234 NZD` and `1 NZD = 1.6234 USD`, and you choose
the true one. The choice holds for the whole file, as does where the rates are
from.

The first 100 rows are shown as read. **Check file** changes nothing: it says how many
rates are new, names each day that already has a rate with both figures, and
lists what is refused by the row in your file. Nothing is loaded until you press
the **Load** button that follows, which counts the rates. One refused row stops the whole file. Rates that are a big step from
the one before are all listed first, and you say they are right. One load holds up
to 2,000 rates in a file of 256 KB.

A file with the headings `date,currency,quote,rate,source` is read as it is,
with its own `quote` and `source` on each row. The person who runs the server
can also load such a file ([operator
guide](../operator/bank-accounts-and-coding.md#exchange-rates)).
