# payroll-nz

New Zealand payroll calculations, as a library with no database, clock, network
or log. It is a plugin of its own that lives in this workspace for now: it
imports nothing from accounting and accounting imports nothing from it, so it
can move out later. There is one payroll plugin per country and no shared
payroll core.

- `src/run/`: words every payroll has: money, dates, input that cannot be read.
- `src/nz/`: everything New Zealand decides.
- `src/nz/rules/`: dated tables. Each row has the first and last day it applies,
  the official page it was read from, and whether that source is draft or final.

## PAYE

`src/nz/calc/paye.ts` works out PAYE, with the ACC earners' levy, and the
student loan deduction for one pay period: weekly, fortnightly, four-weekly or
monthly, on tax codes M, ME, SB, S, SH, ST, SA, their SL forms, and ND, for pay
dates from 1 April 2026 to 31 March 2028. The result names the source of its
rules and says whether it is a draft. The 2027-28 specification is a draft. The
calculation steps for 2026-27 are taken from that draft too, with the 2026-27
figures from the employer's guide, and are checked against the guide's examples.

## Extra pay and tailored codes

`extra-pay.ts` takes one flat rate on a bonus or other extra pay (Income Tax
Act 2007, section RD 17, and the guide and specification above). It needs the
pays of the employment, one entry for each pay period and without extra pays:
the last 4 weeks are annualised, or the 2 pays before this one when employment
ends. The pay the extra pay is paid with is one of them, and is also given on
its own for the student loan. A single earlier pay is annualised on its own,
however old. With two or more, only those in the 4 weeks count, so where none
is, as can happen with monthly pay, the extra pay is taxed as if there were no
earlier pay; the employee may ask for a higher rate.
Redundancy, retiring pay and employee share schemes are not
worked out, and nor is a higher rate the employee asks for. A tailored code
(STC) is entered as its certificate with `tailoredTaxCode`: dates, tax rate and
student loan rate.

Where the ACC levy maximum falls inside an extra pay, the 2026-27 guide takes no
levy on any of it and the 2027-28 specification levies the part below. Each year
follows its own document.

## KiwiSaver and ESCT

`kiwisaver.ts` follows the KiwiSaver Act 2006 (sections 64, 101B to 101D) for
pay dates from 1 April 2026 to 31 March 2028. The employee deduction and the
employer contribution have a base each, because the two count different pay. A
change the employee gives notice of applies to the next pay calculated after it
arrives. Offsets for other superannuation schemes are not worked out.

ESCT takes its rate from the threshold amount the caller gives: last tax year's
pay and employer contributions for someone employed all of it, otherwise the
estimate for this tax year (Income Tax Act 2007, sections RD 65 to 67 and
schedule 1 part D). As Inland Revenue's specification does it (4.21.3), ESCT is
worked on the whole dollars of the contribution and truncated to cents. The 2028 rates are not in the tables, so those dates are
refused.

Each pay says whether the employee is a member, to be enrolled or not a member,
and nothing is deducted or contributed for someone who is not one. Someone to be
enrolled is worked out as a member.

Enrolment and opt-out, taxing the contribution as pay (RD 68), the 39% rate for
defined benefit schemes and the exemption for non-resident visitors are not
worked out.

## Annual holidays and daily pay

`src/nz/calc/` also works out annual holiday pay, relevant daily pay and average
daily pay under the Holidays Act 2003. It stops applying to an employee at their
first pay period that starts on or after 6 August 2028, and from then these are
refused (Employment Leave Act 2026, Schedule 1, clause 6).

- Every payment carries the day it was earned and whether the agreement requires
  it, so 12 months, 4 weeks and 52 weeks are counted from days, not from a number
  of pay periods.
- A payment is also marked `regular` when the employee gets it as a matter of
  course, overtime and incentive included. One-off and irregular payments are
  not, and stay out of ordinary weekly pay.
- The employer decides what a week is: the calculation is given the agreed
  days, with who agreed and when for the record, and never derives them from
  past hours.
- Average daily pay is divided by the days or part days worked or on paid leave,
  which the employer gives, a part day counting as one: a payment may cover many
  days.
- A final leave figure is rounded up to the cent. The Act gives no rounding, and
  this way no payment is under the minimum.
- Within 12 months of starting, holidays taken in advance divide by the weeks
  worked: weeks of unpaid leave come off (s 22(3)).
- Where the Act does not settle a point, the result says so and how it was read.

## Public holidays and other leave

- Dates are entered for 2027 and 2028. Easter, the Monday holidays and Matariki
  change each year. Matariki comes from Schedule 1 of Te Kāhui o Matariki Public
  Holiday Act 2022; the rest from section 44 of the Holidays Act 2003 and the
  calendar. A provincial anniversary is given by the employer.
- A weekend holiday moves by whether the employee would otherwise work that day,
  which the employer decides for each of the dates `weekendHolidayDates` lists.
- Someone on call and not called in earns an alternative holiday only if the
  employer says `hadNoWholeHoliday`: being on call restricted their freedom so
  much that, for all practical purposes, they had no whole holiday (s 59). Being
  on call is not enough.
- The day's pay is given: relevant or average daily pay as above. For work on a
  holiday, the hours and other pay given are those for the time actually worked.
  Work on a holiday paid on average daily pay gives the portion of it for the
  time worked, without penal rates, and the relevant daily pay for that time or
  that it cannot be determined (s 50(1)).
- Months and years of employment are complete on the day of the month the
  employment started, or the day after when the month has no such day.
- Sick and family violence leave are counted in whole days from 6 months after
  starting. A day listed as taken is one that would otherwise have been worked.
  A balance counts the days up to the date asked about. An opening balance is
  given as the date the last entitlement began, the days held on that date,
  carried ones included, and the days taken since.
  Leave taken before it is due is refused.
- A public holiday moved by agreement, in whole or in part, is refused.
- Casual work is refused, so the hours test for leave without 6 months of
  continuous employment is not built.

## Final pay

- `endsOn` is the last day of employment. Each `dayPay` is one day's relevant or
  average daily pay.
- Holiday pay at the end of employment, not the wages to the end date: untaken
  alternative days, untaken annual holidays, the public holidays that would have
  fallen within them, then 8% (ss 23 to 27, 40(3) and 60).
- The 8% base is gross earnings since employment began, or since annual holidays
  last became due, with those three amounts added. Give the earnings without
  them, and with the final wages. Only contractual pay for time worked, paid
  leave and other pay counts. Holidays paid in advance come off.
- Alternative holidays are given in whole days, untaken annual holidays in
  hundredths of a day.
- Once annual holidays have come due, the days not taken are given, or
  `'all-taken'`.
- With `lastEntitledOn` left out, holidays are taken to be due on the anniversary
  of starting. The employer gives the date when unpaid leave or a closedown moved
  it, or `'not-yet'` when the moved date has not come, which is refused after 24
  months.
- `holidaysWithinLeave` finds the public holidays from the days the employee
  would otherwise have worked, which the employer decides. Give it the untaken
  days, and give their pay as `publicHolidaysInLeave`.
- More paid in advance than the 8% comes to is refused, with the code
  `leave-advance-above-final-pay`. Sick, family violence and
  bereavement leave are not paid out. Tax on a final pay is worked out with the
  pay run.

## Pay run

`pay-run.ts` works one person's pay from gross to net: the earnings lines,
PAYE, student loan, KiwiSaver both ways, ESCT and other deductions.
`payslip.ts` and `journal.ts` turn the result into payslip data and into
journal lines.

- Time is summed for each name and rate, then rounded up to the cent.
- The run says how pay is fixed (`payFixedBy`): `hour-or-piece`, `day`, `week`
  or `other` (any other way, such as a salary by the fortnight or the month).
  That is not how often it is paid.
- By the hour or piece, each line of work with minutes reaches the minimum wage
  for those minutes: time, other pay with minutes and public holiday lines for
  work. Pay above the minimum on one line does not cover another. Time takes the
  minimum of the day it was worked, so a day with no rate entered is refused; a
  public holiday worked takes that of the day when the line says it, and other
  pay that of the day it gives (`workedOn`), else of the last day of the pay
  period.
- By the day, week or `other`, the lines of work in one day, week or fortnight
  are taken together and reach the hourly minimum for their minutes. One unit
  does not cover another. Weeks and fortnights are counted from the first day of
  the pay period, which is our reading: the Order does not say when they start.
  `other` is tested by the fortnight. A period that is not whole weeks or
  fortnights is refused, as most months are. When the period holds more than one unit, every line of work is dated.
- A unit with fewer than 8, 40 or 80 hours of work, paid less than the Order's
  rate for the whole day, week or fortnight, is paid with a
  `pay-below-the-minimum-for-the-unit` notice: how that floor treats part-time
  staff is not stated. Its `unit` is `day`, `week` or `fortnight` and `from` is
  the first day of that unit. Its `minutes` are those worked, its `minimum` is the whole
  unit's rate and its `amount` is what the unit is paid, leave included and
  `for-minutes-on-other-lines` pay left out.
- Other pay says the minutes paid, or `not-wages` for
  an allowance or a reimbursement, which does not count, or
  `for-minutes-on-other-lines` for commission, productivity pay or a top-up,
  which adds no minutes and is the only pay that may make up a shortfall on
  other lines. The Minimum Wage Act 1983 says nothing about commission or
  productivity pay: counting them is our reading, not verified.
- A deduction for board or lodging says so (`provides`). It is at most the cash
  value agreed (`agreedCashValue`), or, with none fixed, 15% for board and 5%
  for lodging of the pay period's minutes at the minimum wage (Minimum Wage Act
  1983 s 7(1)). Leave not worked counts, but for no more than it is paid. With no
  value agreed there is no cap under 16.
- Leave that was not worked may be below the minimum wage for its minutes, as
  average daily pay can be (Holidays Act 2003 s 9A). It is paid, with a
  `leave-below-minimum-wage` notice of the amount and the minimum for the
  employer to check. A public holiday line says whether it was worked (s 50).
- Someone paid under a minimum wage exemption permit (`minimumWage` given as
  `exemption-permit`) is refused.
- The employer says who is on the starting-out or training wage, and confirms
  that its conditions are met (`lowerWageConditionsMet`), for this pay only:
  nothing carries it to the next. The conditions are those of clause 3 of the
  Minimum Wage Order 2026
  (https://www.legislation.govt.nz/regulation/public/2026/0016/latest/whole.html),
  and the refusal states them. There is no minimum under 16, and then what the
  employer said is not looked at.
- An alternative holiday exchanged for payment (Holidays Act 2003 s 61) is
  refused.
- ACC weekly compensation paid by the employer has its own line: the employee
  deducts KiwiSaver from it, and the employer contributes only if the line says
  so (KiwiSaver Act 2006 s 4). Accommodation provided as a benefit and overseas
  living costs are refused. A cash accommodation allowance for work in New
  Zealand is other pay.
- The day a leave line was taken is in the pay period, or before it and after
  the last of `earlierPays`, and then paid late as wages; only annual holidays
  are paid ahead. In a run that ends employment, annual, alternative and public
  holiday leave lines say the day. Holiday pay paid out is an extra pay.
- An extra pay, such as a bonus or a lump sum of holiday pay at the end of
  employment, is marked `extra` and taxed as one.
- `earlierPays` are the pays of the employment before this one, one for each pay
  period and without extra pays. The rate on an extra pay rests on them. The pay
  run adds this pay's own wages, so an entry on or after its pay date is refused,
  unless this run holds only extra pays. Such a run is refused for someone
  repaying a student loan: the threshold depends on the wages of the period.
- A deduction needs written consent or a law that requires it (Wages Protection
  Act 1983). A KiwiSaver contribution from inside the pay agreed is refused.
- The payslip shows family violence leave only as leave.
- The journal holds totals by role, with the run's id and pay date: no names or
  hours. With one or two employees a total is close to one person's pay.
  Debits are `wages` (gross) and `employer-kiwisaver`. Credits are
  `paye-payable`, `student-loan-payable`, `kiwisaver-payable` (both
  contributions less ESCT), `esct-payable`, `other-deductions-payable` and
  `net-pay-payable`. A role with nothing in it is left out.

## Employment information file

`file/employment-information.ts` writes the `HEI2` file that is uploaded to myIR
for each pay day, or a nil return. The layout is section 3.4.2 of Inland
Revenue's [payday filing file upload specification](https://www.ird.govt.nz/digital-service-providers/services-catalogue/returns-and-information/payday-filing/payday-filing-through-file-upload-services)
dated 9 December 2026. A pay date outside 1 April 2027 to 31 March 2028 is
refused.

- Amounts are whole cents. The KiwiSaver employer contribution is filed after
  ESCT.
- Text the file cannot hold is refused, so the caller writes a name that has a
  macron without it.
- Each employee's pay is what `calculatePay` returned. An employee paid on two
  tax codes has two lines. One with no IRD number is filed as 000000000, and
  only on tax code ND.
- The caller gives the minutes paid, and hours are filed to two decimal places.
  None is filed as 0, for an employee whose hours are not held.
- A start or finish date is filed only when it falls in the pay period, so the
  caller can always give both. The exception is a start date already filed with
  the employee's details, for which it passes null.
- Child support, extra student loan deductions, payroll giving, schedular
  payments, prior period adjustments and employee share schemes are filed as
  nil, as none of them is worked out.

`employmentAmendmentFile` writes the `EIA2` file (section 3.5) that corrects a
pay day already filed with `HEI2`. Each change gives the employee's
details and pay as filed, what replaces them, or both: one alone removes or
adds a line. The
figures given are written as they are, never worked out again, so keep what was
filed: the app does not store it yet.

`employeeDetailsFile` writes the `HED2` file (section 3.2) for new and departing
employees, with their tax codes. `name` is the one used on the employment
information file, and `filedOn` the day the file is uploaded. A new employee
needs a KiwiSaver status. A null `irdNumber` is filed as 000000000, and only on
tax code ND. Titles,
exempt income, address unit and building, KiwiSaver opt-outs and non-resident
contractors are not written: file those in myIR. The specification says that
from 13 March 2027 a new employee is filed this way or in myIR before their
first employment information file; this file is written from 1 April 2027 only.

## Due dates

`employmentInformationDueOn` gives the last day for filing a pay day's
employment information: two working days after it (Tax Administration Act 1994
s 23E). A working day is as in the Income Tax Act 2007 s YA 1: not a weekend, one
of the national public holidays, or a day from 25 December to 15 January. A
provincial anniversary day counts as a working day. This is the date for electronic filing; the
longer paper dates are not worked out.

`deductionPaymentFor` gives how often the deductions are paid and the last day
for the payment a pay day belongs to (Income Tax Act 2007 ss RD 4 and RA 15).
Below $500,000 of PAYE and ESCT it is the 20th of the next month. Otherwise it is
the 20th of the same month for pay days up to the 15th, and the 5th of the next
month for the rest, or 15 January for late December. The employer gives the
amount: the preceding tax year's, or for a new employer the current year's, added
up over all their businesses and any group treated as one employer. A payment
date on a weekend or holiday is given as it is: check with Inland Revenue whether
it may be paid later.

Both cover pay days from 1 April 2027 to 31 March 2028.

## Refusals

A case that is not built, or a date no table covers, is refused with a message
that says what to do by hand. What is unknown is refused by name, never guessed
as zero or as the usual case.

Money is a `bigint` of cents with its currency code, `NZD`. A published test case names its
document, version and page. All people and pay in tests are invented or come
from those published cases.

## Sources

Leave rules come from the Holidays Act 2003, as at 20 December 2023. Tax rates,
calculation rules and test cases come from publications of Inland
Revenue (New Zealand), used under
[Creative Commons Attribution 4.0](https://www.ird.govt.nz/about-this-site/conditions-of-use/copyright):

- IR335, Employer's guide, September 2026.
- Payroll calculations and business rules specification, 1 April 2027 to
  31 March 2028, draft.
- Payday software developers casebook (CASE), V0.8, 09 December 2026.

The due dates come from those sections and from Inland Revenue's page
[Paying deductions](https://www.ird.govt.nz/employing-staff/payday-filing/paying-deductions-to-inland-revenue),
read on 25 December 2026.

The day counts in two final pay tests follow the examples of Employment New
Zealand's [Final pay](https://www.employment.govt.nz/pay-and-hours/pay-and-wages/final-pay)
page, modified 2 November 2026.

```sh
./dev nx run-many -t typecheck test -p payroll-nz
```
