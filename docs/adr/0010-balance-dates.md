# 0010. Balance dates

Status: accepted, 2026-12-26, amended 2026-12-29. Amends [0005](0005-storing-tax.md).

## Context

A financial year ends on a balance date. Reports need it whether or not a
business is registered for tax, a business can change it, and earlier years keep
the one they had. 0005 held its month among the tax settings, so books without a
registration could have none.

## Decision

- The balance date belongs to the books: dated months, only added. The tax
  settings no longer hold it.
- Set-up stores one for all dates, from the operator or else the default of the
  country module.
- The financial year in which it changes runs from the day after the previous
  balance date to the next balance date of the new month. The date the change
  applies from decides whether that one year is shorter or longer than a year.
- Whether tax periods fit a balance date is a rule of the country module. It is
  checked when a tax setting is written, when a balance date is changed and
  wherever a setting is read, against the month held on that date.
- A change that a tax setting does not fit is stored, and names the setting, so
  neither change has to wait for the other. It is refused where tax is already
  booked under that setting, because neither history can be rewritten.
- The owner's page does not store a change a setting does not fit. It offers to
  change the filing period in the same step, and writes both or neither: the old
  periods run to the new balance date and the new ones start the next day.
  Nothing records that they were saved together. A balance date change counts as
  joined to a tax setting that starts the day after its first year end where the
  setting before it does not fit the new month. It is taken back with it.
- While nothing is booked a chosen date replaces the one held for all dates: a
  later row for the same start day is added, and the latest one counts.

## Consequences

A report takes the start of a year from the balance dates of the books. Until a
fitting tax setting follows a change, tax is refused from the date the old one
stopped fitting. A change dated in the past changes how the reports of those
years are split the next time they are asked for. An owner takes back the last change while nothing
depends on it, by adding rows that give the month before it from its start day
on; a row that repeats the month before it changes nothing. Otherwise a wrong
change is repaired by a later one, and the dates between keep the wrong month.
