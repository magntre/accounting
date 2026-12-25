# ird-nz

The files New Zealand's Inland Revenue takes, as a library with no database,
clock, network or log. It belongs to the Inland Revenue plugin: it imports only
`../nz-values`, and nothing else in the workspace imports it. The callers give
the figures; nothing here works out pay or due dates.

## Employment information file

`countries/nz/file/employment-information.ts` writes the `HEI2` file that is
uploaded to myIR for each pay day, or a nil return. The layout is section 3.4.2
of Inland Revenue's [payday filing file upload specification](https://www.ird.govt.nz/digital-service-providers/services-catalogue/returns-and-information/payday-filing/payday-filing-through-file-upload-services)
dated 9 December 2026. A pay date outside 1 April 2027 to 31 March 2028 is
refused.

- Amounts are whole cents, none below zero. The KiwiSaver employer contribution
  is filed after ESCT.
- Text the file cannot hold is refused, so the caller writes a name that has a
  macron without it.
- A line is one employee's pay on one tax code. An employee paid on two has two
  lines. One with no IRD number is filed as 000000000, and only on tax code ND.
- The caller gives the minutes paid, and hours are filed to two decimal places.
  None is filed as 0, for an employee whose hours are not held.
- A start or finish date is filed only when it falls in the pay period, so the
  caller can always give both. The exception is a start date already filed with
  the employee's details, for which it passes null.
- Child support, extra student loan deductions, payroll giving, schedular
  payments, prior period adjustments and employee share schemes are filed as
  nil.

`employmentAmendmentFile` writes the `EIA2` file (section 3.5) that corrects a
pay day already filed with `HEI2`. Each change gives the line as filed, what
replaces it, or both: one alone removes or adds a line. The figures given are
written as they are, so keep what was filed.

## Employee details file

`employeeDetailsFile` writes the `HED2` file (section 3.2) for new and departing
employees, with their tax codes. `name` is the one used on the employment
information file, and `filedOn` the day the file is uploaded. A new employee
needs a KiwiSaver status. A null `irdNumber` is filed as 000000000, and only on
tax code ND. Titles, exempt income, address unit and building, KiwiSaver
opt-outs and non-resident contractors are not written: file those in myIR. The
specification says that from 13 March 2027 a new employee is filed this way or
in myIR before their first employment information file; this file is written
from 1 April 2027 only.
