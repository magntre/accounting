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

A case that is not built, or a date no table covers, is refused with a message
that says what to do by hand. Nothing is guessed.

Money is a `bigint` of cents with its currency code, `NZD`. A published test case names its
document, version and page. All people and pay in tests are invented or come
from those published cases.

```sh
./dev nx run-many -t typecheck test -p payroll-nz
```
