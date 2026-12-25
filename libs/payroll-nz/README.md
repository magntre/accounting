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

Extra pay, tailored codes (STC), KiwiSaver and ESCT are not worked out yet.

## Refusals

A case that is not built, or a date no table covers, is refused with a message
that says what to do by hand. Nothing is guessed.

Money is a `bigint` of cents with its currency code, `NZD`. A published test case names its
document, version and page. All people and pay in tests are invented or come
from those published cases.

## Sources

Rates, calculation rules and test cases come from publications of Inland
Revenue (New Zealand), used under
[Creative Commons Attribution 4.0](https://www.ird.govt.nz/about-this-site/conditions-of-use/copyright):

- IR335, Employer's guide, September 2026.
- Payroll calculations and business rules specification, 1 April 2027 to
  31 March 2028, draft.
- Payday software developers casebook (CASE), V0.8, 09 December 2026.

```sh
./dev nx run-many -t typecheck test -p payroll-nz
```
