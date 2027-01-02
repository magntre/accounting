# Payroll, New Zealand

## Operator commands

The commands are those of `apps/payroll-nz/src/commands.ts`. To run payroll on
its own server, use [the payroll bundle](../../deploy/payroll-nz/README.md). The database is `payroll_nz`, on the installation's
server, owned by the role `payroll_nz_migrator`. The role `payroll_nz_server`
owns nothing. Both roles and the database are made by whoever runs the server.

| Command | What it does |
|---|---|
| `migrate` | brings the database up to this release, as its owner |
| `serve` | runs the [web server](#web-server) |
| `check` | refuses a database or a role that could get round tenant isolation; every command but `migrate` runs it first |
| `setup --tenant T --time-zone Z [--name NAME]` | records the employer of a tenant, and the name printed on payslips |
| `employees import --tenant T --by NAME` | reads employees as CSV on standard input |
| `employees list --tenant T` | writes them as the same CSV |
| `employments import --tenant T --by NAME` | reads employments as CSV on standard input |
| `employments list --tenant T` | writes them as the same CSV |
| `declarations import --tenant T --by NAME` | reads tax and KiwiSaver declarations as CSV on standard input |
| `declarations list --tenant T` | writes them as the same CSV |
| `terms import --tenant T --by NAME` | reads the terms of employments as CSV on standard input; `--not-hourly include` takes rows the app cannot pay |
| `terms list --tenant T` | writes them as the same CSV |
| `opening-pay import --tenant T --by NAME --switch-date D` | reads the pay before the switch to this app as CSV on standard input |
| `opening-pay list --tenant T` | writes it as the same CSV |
| `opening-days import --tenant T --by NAME` | reads the days of work before the switch as CSV on standard input |
| `opening-days list --tenant T` | writes them as the same CSV |
| `opening-leave import --tenant T --by NAME` | reads where each employment's leave stands as CSV on standard input |
| `opening-leave list --tenant T` | writes it as the same CSV |
| `history show --tenant T --employee CODE` | writes one employee's history from before the switch |
| `export --tenant T --by NAME --out FILE` | writes [everything about the employer](#export) to a new file |
| `restore --tenant T --by NAME --in FILE` | loads an export into an installation that [has no such employer yet](#restore) |
| `users add --tenant T --by NAME --provider P --name NAME --role owner\|clerk` | adds a user and writes a one-time code to link their account |
| `users code\|unlink\|disable --tenant T --by NAME --user ID` | issues a new code, unlinks or disables a user |
| `users list --tenant T` | lists the users and their roles |

Running `setup` again with the same values does nothing; with another time zone
it is refused. A wrong tenant or time zone cannot be changed yet. Another
`--name` changes the name; spaces around it are dropped. A payslip shows the one the employer had when its run
was calculated, and none if it had none then. Exit codes: `0`
done, `1` failed, `2` input or settings refused, `3` the check refused the
database.

| Setting | Value |
|---|---|
| `PAYROLL_NZ_DATABASE` | `postgres://payroll_nz_server@host:5432/payroll_nz` |
| `PAYROLL_NZ_MIGRATOR_DATABASE` | the same as the owner, for `migrate` only |
| `…_PASSWORD_FILE` | a file holding the password of either |
| `PAYROLL_NZ_INSECURE_DATABASE_CONNECTION` | `1` turns TLS off, for tests only |
| `PAYROLL_NZ_SIGNIN_PROVIDERS` | the provider names `users add` accepts; any name when not set |
| `PAYROLL_NZ_LINK_CODE_MINUTES` | how long a one-time code works, 30 by default |

### Export

`export` writes a zip of CSV files, one or more for each table of the employer,
and `manifest.json`. The folder `plain/` holds employees, employments, terms,
pays, hours, leave and the confirmed working days for a person to read, by employee code and name;
`plain/0-read-me.txt` says what each column holds, and the manifest lists these
files under `plain`, each with its `name`, `rows`, `sha256` and `bytes`. `restore` does not read them. Sessions and one-time codes are left out. All of it is read
at one moment. The export is recorded as it starts, so one that then fails is
recorded too.

The manifest gives the `format` of the archive (2), the `application`
(`payroll-nz`), when it `began`, the last `migration` of the database, the
tables `leftOut`, and `tables`, a list. Each entry names its `table` and gives
its number of `rows`, its `columns` with their `name` and database `type`, and
its `files` with their `name`, `sha256` and `bytes`. A table can have several
files, each with the heading row, to be read in the order listed. CSV is UTF-8
with CRLF line ends. An empty value is absent from the database, unless it is
empty text: the file then has `empty`, such as `{"note": [2]}`, giving for each
column by name the numbers of those rows, counted from 1 after the heading.
Text that a spreadsheet would run as a formula starts with an added `'`, except
in the rows that the file's `literal`, shaped as `empty` is, lists: there the
`'` is the value's own.

**The file holds everyone's pay, dates of birth and leave, unencrypted.** A kind
of `family-violence` in the leave table is family violence leave. The file is
new, readable only by its owner, and never overwritten. Keep it where only the
operator can read it, and remove it when it is no longer needed.

### Restore

`restore` loads an export into a database that has been migrated to the same
last migration as the one it was made from, and has no employer with the tenant
id given. Do not run `setup` first. The id may differ from the old one; journals
already booked then stay in the old tenant's books. All is
loaded in one transaction: a refused restore leaves nothing behind. It is
recorded in the new installation.

Users sign in as before if the sign-in providers are the same. Sessions and
one-time codes are not in the export. Numbers that only order records are given
anew, in the same order. Stop the old installation before you make the export:
what it saves afterwards is not in the file, and both may send a journal that
was waiting.

A restore is for moving to another installation. It trusts the file: restore only
an export you made. Backups of the database remain the way to recover.

### Employees

An import takes every row or none. It adds employees, and changes the name or
the numbers of those whose `employee` code is already there; a date of birth
cannot be changed, and no employee is removed. Who imported, when, and which
columns changed are recorded, not the values. Running the same file again
changes nothing, so an import whose answer was lost can be repeated; it then
reports the rows as unchanged.

A file holds 1 to 500 employees, in UTF-8, at most 1 MiB. `list` writes them
all, so a longer list is split before it is imported, each part under the same
first line. The first line is the column names below, in their order.

Payroll holds no full IRD or bank account number: the plugins that send them do.
Each cell is filled, with `none` where there is nothing.

| Column | Value |
|---|---|
| `employee` | the employer's own code, at most 20 characters |
| `name` | at most 100 characters |
| `born` | YYYY-MM-DD, from 1900 to today in the employer's time zone |
| `ird_number`, `bank_account` | `given-and-valid` or `not-given`, never the number |
| `ird_last_digits`, `bank_last_digits` | the last 3 and the last 4 digits, or `none` |
| `ird_reference`, `bank_reference` | where the full number is held, or `none` |

A cell that looks like a full number, any eight digits in a row once spaces and
punctuation are left out, is refused, in an `employee` code too. So is a name or
code that starts with `=`, `+`, `-` or `@`, or holds a control character.
`given-and-valid` is the sender's statement: payroll never sees the number, so
whoever holds it checks it.

### Employments

Import the employees first. The file works as the employees file does: every row
or none, 1 to 500 rows, `none` where there is nothing.

| Column | Value |
|---|---|
| `employee` | the employee's code |
| `role` | at most 100 characters; one employee may hold two roles at once |
| `start`, `end` | YYYY-MM-DD; the first and the last day of the employment; `end` is `none` while it runs |
| `end_reason` | at most 200 characters, given with an end |
| `continues_role`, `continues_start` | both `none`, or the role and start of the employee's earlier, ended employment that this one continues |

A start is not before the employee's date of birth.

An employment is named by its employee, role and start. An import adds it, or
ends one that was running; an end, once set, cannot be changed by an import, and
no employment is removed. A date of birth or an end that was mistyped can be put
right as a correction, which keeps the old value and is refused where an
approved pay run rests on it; no command does that yet. Two employments of one employee in one role never overlap,
so a new one starts after the last day of the old. A role is written one way: the
same words in another case or spacing are refused. An employment is continued by
one other at most.
Running a file again changes nothing, unless a later import ended one of its
running employments: that file is then refused.

### Declarations

The file works as the employees file does, with this first line. The employees
are imported first.

```
employee,dated,received,tax_code,kiwisaver,kiwisaver_rate,esct_amount
```

`dated` is the date on the declaration and `received` the day the employer got
it: not before `dated`, not after today in the employer's time zone. One
declaration of an employee is taken for a day received. It is never changed or
removed: one received on another day is added beside it. Correcting a wrong one
is not built yet, and which one a pay run applies is decided with pay runs.

| Column | Takes |
|---|---|
| `tax_code` | the code from the IR330, such as `M`, `ME SL`, `SH` or `ND`; a tailored code (`STC`) is refused for now |
| `kiwisaver` | `member`, `to-be-enrolled` or `not-a-member` |
| `kiwisaver_rate` | `default`, `reduced`, `nothing` (no deduction from pay) or a percentage an employee can choose now; `none` for `not-a-member` |
| `esct_amount` | the yearly amount the ESCT rate is worked from, in dollars and cents up to 9999999.99; `none` for `not-a-member` |

### Terms

The file works as the employees file does, with this first line. The
employments are imported first.

```
employee,role,start,dated,pay_fixed_by,rate,rate_per,overtime_rate,pay_cycle,work_pattern,week_days,day_hours,agreed_by,agreed_on,holiday_region
```

A file without the `overtime_rate` column is refused: add it with `none`.
`employee`, `role` and `start` name an employment as it is on record. `dated` is
the day the terms apply from, inside that employment. Terms are never changed or
removed: a change is another row with its own `dated`, which may be earlier than
one on record, so history can be given in any order. `terms list` writes amounts,
hours and the days of a work pattern in one form, which may not be the one
imported.

A row that says otherwise than the terms on record for its date is refused. When
those on record are wrong, `terms import --corrections include` takes it as a
correction: it is recorded beside them and used from then on, and the wrong row
stays on record. Terms that pay in an approved run was worked out on cannot be
corrected. There is no way to take a row back: where one is dated wrongly, give
the right date its row and correct the other to what applied on its date.

| Column | Takes |
|---|---|
| `pay_fixed_by` | what the agreement fixes pay by: `hour-or-piece`, `day`, `week` or `other` |
| `rate` | dollars and cents, more than 0 and at most 9999999.99 |
| `rate_per` | `hour`, `day`, `week`, `fortnight`, `four-weeks`, `month` or `year`; `hour` goes with `hour-or-piece` and no other, and piece rates are not taken yet |
| `overtime_rate` | dollars and cents paid for an hour of overtime, more than 0 and at most 9999999.99, or `none`; only with `rate_per` `hour`. It is the rate itself, not an addition to `rate` |
| `pay_cycle` | `weekly`, `fortnightly`, `four-weekly` or `monthly` |
| `work_pattern` | the days worked, `mon` to `sun`, each once with its hours (more than 0, at most 24, two decimals), such as `mon=8 tue=7.5`, or `not-specified` |
| `week_days` | the days in the agreed working week, up to 7 with two decimals, or `none` |
| `day_hours` | the hours agreed for a day, more than 0 and at most 24, in whole minutes such as `7.5` or `7:20`, or `none` |
| `agreed_by`, `agreed_on` | who agreed them, in at most 100 characters, and the day, not after today in the employer's time zone; both are given when `week_days` or `day_hours` is, and both are `none` otherwise |
| `holiday_region` | the [anniversary day](https://www.employment.govt.nz/leave-and-holidays/public-holidays/public-holidays-and-anniversary-dates) observed: `auckland`, `taranaki`, `hawkes-bay`, `wellington`, `marlborough`, `nelson`, `canterbury`, `canterbury-south`, `westland`, `otago`, `southland` or `chatham-islands` |

### Opening pay

What was earned before this app takes over. The switch date is the first day it
does, at most tomorrow; the first import records it for the employer, and `opening-pay list` does not write it. The file has this first line
and at most 2000 rows, one per payment or per day of earnings:

```
employee,role,start,period_start,period_end,earned_on,kind,amount,contractual,regular
```

| Column | Takes |
|---|---|
| `employee`, `role`, `start` | an employment as it is on record |
| `period_start`, `period_end` | the pay period, ending before the switch date and not after today |
| `earned_on` | the day earned, inside the period and the employment |
| `kind` | `time-worked`, `paid-leave`, `other-pay`, `reimbursement`, `employer-superannuation`, `acc-weekly-compensation` or `cash-up` |
| `amount` | dollars and cents, 0 to 9999999.99; take a reversal off the payment it corrects. A period with no pay is a row of 0 |
| `contractual` | `yes` if the agreement requires the payment, else `no` |
| `regular` | `yes` if it is a regular part of pay, else `no` |

The pay periods of an employment follow each other without a gap or overlap,
from 12 months before the switch date, or its start if that is later, up to the day
before the switch date or its end. All of an employment's pay comes in one file,
so more than 2000 rows go in several files, each holding whole employments. The
same row twice is refused. If one employment has more rows than a file takes,
add up its rows of one day that match in kind, contractual and regular before
importing: the app does not add them up.
Importing the same again changes nothing; correcting it is not built yet.

### Opening days

The days behind the opening pay, imported after it. The file has this first
line and at most 2000 rows:

```
employee,role,start,date,day,hours
```

| Column | Takes |
|---|---|
| `employee`, `role`, `start` | an employment as it is on record |
| `date` | a day inside the employment and inside a pay period of its opening pay |
| `day` | `worked`, or `paid-leave` for a day paid and not worked |
| `hours` | more than 0 and at most 24, in whole minutes: `7.5` or `7:20` |

A part day counts as a day. A date has at most one row of each sort, so add the
hours of its shifts together. A day worked in part and on paid leave in part is
two rows, at most 24 hours together in one employment. **A day not listed is taken as neither
worked nor paid**, so list every one that was. All of an employment's days come
in one file, so more than 2000 rows go in several files, each holding whole
employments. Importing the same again changes nothing; correcting it is not
built yet.

### Opening leave

Where leave stands on the switch date, one row per employment, imported after
the opening pay. The file has this first line and at most 500 rows:

```
employee,role,start,annual_since,annual_moved,annual_days,advance_days,cashed_up_days,sick_since,sick_moved,sick_days,alternative_days,unpaid_weeks_agreed,unpaid_weeks_other
```

| Column | Takes |
|---|---|
| `employee`, `role`, `start` | an employment as it is on record, started before the switch date |
| `annual_since` | the last day annual holidays were earned (the entitlement date), or `none` if there has been none |
| `annual_moved` | `none` if `annual_since` follows from the start date, else why not, such as a closedown or unpaid leave; a reason may leave the first date `none`, not a later one |
| `annual_days` | days of earned holidays not taken, `all-taken`, or `none` with no `annual_since` |
| `advance_days` | days taken in advance of the next entitlement, or `none` |
| `cashed_up_days` | days paid out since `annual_since`, or `none` |
| `sick_since`, `sick_moved` | the same for sick leave, first earned after six months |
| `sick_days` | days of sick leave left, `all-taken`, or `none` with no `sick_since` |
| `alternative_days` | alternative holidays not taken, or `none` |
| `unpaid_weeks_agreed`, `unpaid_weeks_other` | weeks of unpaid leave in the last 12 months that were, or were not, agreed to count; whole weeks, or `none` |

The start date is that of the first employment this one continues, if it continues
any. Days take at most two decimals. A date the start date does not give is refused
without a reason. Final pay reads all pay since holidays last came due,
and is refused if the opening pay does not reach back that far. Family violence leave is not recorded here.
Importing the same again changes nothing; correcting it is not built yet.

### History of one employee

`history show` writes what holiday pay will read for one employee, to compare
with the old system: for each employment, together with those it continues, the
opening leave, pay and days, and sums to the end of the last pay period. The sums are gross earnings over 28 days
and over 12 months, by the day earned, and the days worked or on paid leave over
364 days. They are not holiday pay, which may count a whole pay period longer
than 28 days, and only regular payments.

## Users

A clerk sees names, hours and leave, and enters them. A clerk sees no pay rate,
tax code, amount or reason for sensitive leave. An owner also approves, sees pay,
and alone enters and decides family violence leave. An owner does not approve
their own entry while another linked, enabled owner may: when that person is
away for long, `users disable` or `users unlink` them. Payroll keeps its own
users and sessions: no accounting account or session works here. The web server
checks the user's role on every request. The commands above do not check it
([ADR 0005](../../docs/adr/0005-sign-in.md),
[ADR 0011](../../docs/adr/0011-payroll-users.md)).

## Web server

`serve` listens for browsers over TLS 1.3 and serves the pages of
`apps/payroll-nz-web`, for hours, leave and pay runs. The sign-in provider
returns to
`/auth/callback` under the origin. When stopped, it first finishes the requests
under way, for up to `PAYROLL_NZ_WEB_REQUEST_SECONDS`, 30 unless set.

| Request | Answer |
|---|---|
| `GET healthz` | `{"status":"ok"}`, or 503 without the database |
| `GET api/signin/providers` | the providers' names and labels |
| `POST api/signin` with `{"provider"}` | `{"redirect"}`, the provider's address; the first time also send `"code"`, the one-time code of `users add` |
| `GET api/session` | `{"user":{"name"},"permissions","timeZone"}` |
| `DELETE api/session` | 204, and signs out |
| `GET api/hours?day=` | the week that holds the day: a row for each employment |
| `POST api/hours` with `{"employmentId","date","ordinarySeconds","overtimeSeconds"}` | 201 `{"id"}` |
| `GET api/leave?day=` | the eight weeks from the day's Monday: each absence |
| `POST api/leave` with `{"employmentId","date","kind","takenSeconds"}` | 201 `{"id"}` |
| `POST api/hours/approvals`, `POST api/leave/approvals` with `{"ids"}` | 204 |
| `GET api/working-day?employment=&day=` | whether the day would otherwise have been a working day: `proposal`, `answer`, `working` and `partWorked` |
| `POST api/working-days` with `{"employmentId","date","working","reason"}`, and if wanted `"paySeconds"`, `"overtimeSeconds"`, `"averagePay"` and `"partDay"` | 201 `{"id"}` |
| `GET api/holiday-pay-agreement?employment=` | `agreement`: the current record of the agreement under section 27(1)(a) that annual holidays are paid in the pay of the period, or null where none was ever recorded. Its `agreedOn` is null where it no longer stands. Owners only |
| `POST api/holiday-pay-agreements` with `{"employmentId","agreedOn"}`, and `"replaces"` to change one | 201 `{"id"}`. `"agreedOn": null` records that the agreement no longer stands |
| `GET api/pay-runs?before=` | 50 runs, newest period first, with how many each pays and its gross and net, and `next` |
| `GET api/pay-run?id=` | the run, `afterLastDay` (`employmentId` and `lastDay` of each whose last day, in the period or before it, was recorded after the run was approved, or after it was calculated if it is not approved; empty once the run is replaced), `bornChanged` (the `employmentId` of each paid on a date of birth that has since been corrected to one giving a different age for a minimum wage or KiwiSaver check), the employer’s name when it was calculated (`employerName`, or `null`), a payslip for each employment it pays and whom it leaves out (`leftOut`, each with a `reason` and `paidElsewhere`, true where they were paid for the period another way, and `recorded`, true while what they were paid is on record). Until it is approved, `unworked` lists each employment it covers where a day its terms say is worked has neither hours nor leave, other than a public holiday or a day answered as not one to be worked (`days`; `none` when the period has neither hours nor leave). Where the terms set no days, it lists one with no hours in the period (`none`, with the days of any leave in `leave`) |
| `GET api/people` | each person's `code`, `name` and employments (`role`, `start`, `end`), and nothing else about them |
| `GET api/people/person?code=` | born date, number details, employments and what is `missing` before they can be paid. Each employment has `paidAfter`: the approved runs (`run`, `from`, `to`, and `correction`, the id of one waiting, or `null`) whose period holds its end or comes after it and that were approved before the end was recorded, without those an approved correction replaced. `bornSince` lists the approved runs (`run`, `from`, `to`, `correction`) worked out on a date of birth whose replacement gives a different age for a check. Owners only, as are the calls below |
| `POST api/people/born` with `{"code","born"}` | `runs`: the approved runs (`run`, `from`, `to`, `payDate`) that would answer an age check differently with that date of birth. Saves nothing, and is a `POST` so that the date stays out of request logs. Empty for an unknown code, and when a role starts before the date, which is refused when saved |
| `POST api/people` with `{"code","name","born","ird","bank"}` | 204. `ird` and `bank` are `{"state"}`, with `lastDigits` and `reference` when given |
| `POST api/people/changes` with the same | 204, and puts right a name, born date or number details. A born date that changes an age check on approved pay is refused unless `seen` holds the id of every such run |
| `POST api/people/employments` with `{"code","role","start","end"}`, and `"endReason"` with an end | 204 |
| `POST api/people/ends` with the same, `end` of null takes an end back | 204 |
| `POST api/pay-runs` with `{"frequency","from","payDate"}`, and if wanted `"replaces"` and `"leaveOut"` | 201 `{"id"}` |
| `POST api/pay-runs/approvals` with `{"id"}`, for a correction that pays someone less `"overpaid"`, for a run that leaves someone out `"leftOut"`, for a correction that takes someone in `"notElsewhere"`, and for a run with people who have no hours, or none on a day their terms say they work, their ids as `"noHours"` | 204 |
| `POST api/pay-runs/marks` with `{"id","kind","on"}`: `kind` is `paid` or `filed`, and `"on": null` takes the date back. Sending the date that already stands adds nothing, otherwise the last one sent stands. A run that is not approved is refused as `not_approved`, a later day than today as `future_date` | 204 |
| `POST api/pay-runs/discards` with `{"id"}` of a correction not yet approved | 204: the correction is removed |

Without `day` it is today where the employer is. `before` takes the `next` of the
last answer and gives the older runs; `next` is `null` when there are none. A date is `YYYY-MM-DD`.
Times are seconds in whole minutes (`"26400"` is 7 hours 20 minutes), as strings of up to five digits. A record kept before whole minutes were required may hold another value, which a run refuses until it is corrected. `ids` holds up to
500. `kind` is one of `annual`, `public-holiday`, `alternative`, `sick`,
`bereavement`, `family-violence` and `unpaid`. A correction sends `"replaces"`
with the id it corrects. A day that
has an answer refuses another without it as `already_answered`, also when the
same one is sent again after a lost reply: read the day to see what was
recorded. A request that cannot be read answers 400
`bad_request`, and a user who may not do it 403. What the rules under Hours and
Leave do not take answers 400 with `error.code` `refused` and the reason in
`error.details`. A day is entered once and a record corrected once, so a request
sent again adds nothing: it is refused as `already_entered`, or `not_current`
for a correction. The hours and leave answers hold no pay. The pay run calls
need an owner. Money is `{"currency","minor"}` with the cents as a string. The
last day of a period follows from `frequency` and `from`.
A run takes each person's regional anniversary day from `holiday_region` in
their terms.
`"replaces"` names the run a new one corrects. Naming an approved run makes a correction
waiting beside it, and is refused as `not_current` while one is waiting already. To work a
waiting correction out again, name the correction: the new one takes its place.
Someone the corrected run paid who has no hours or leave left in the period is in
the correction with a pay of nothing, and is named in `overpaid` like anyone
paid too much. A correction with nothing to book is sent to accounting only where
it replaces a run that stands there; otherwise it is never sent and gets no
answer.
`"overpaid"` holds `{"employment","answer"}` for each person whose gross and net
pay the correction lowers, and nobody else: those are the entries of `overpaid`
in `GET api/pay-run`, with `over`, the difference in net pay. `answer` is what
has happened to the money: `not-paid`, `paid-back`, `agreed` (that it will be
paid back) or `neither`. For `neither` the pay goes on counting as paid for tax. A run that cannot be worked out is refused
as `not_worked_out`, with each reason in the `value` of its detail. A reason
that leaving one employment out would lift has the code `cannot_pay` instead,
and its `value` is the employment’s id, a space and the reason as
`not_worked_out` words it. For someone the corrected run paid the code is
`cannot_correct`, with the same `value`: they cannot be left out. `"leaveOut"` holds
`{"employment"}`, each with a `"note"` of up to 200 characters if wanted. One
that can be worked out is paid as usual, whatever `"leaveOut"` says, unless a
correction sends `"paidElsewhere": true` for someone the corrected run left out:
they were paid for the period another way and stay left out. Anyone else sent so
is refused as `not_left_out`. `"leftOut"`
is the ids of exactly the employments in `leftOut` of `GET api/pay-run`, or the
approval is refused as `unconfirmed`. A correction
also has `takenIn` in the `GET`: the ids of the employments the replaced run left
out and this one pays. `"notElsewhere"` is exactly those ids, saying none of them
was paid for the period another way, or the approval is refused as `unasked`. `"noHours"` is
the `employmentId` of exactly the entries of `unworked`, saying each did not work
those days, or the approval is refused as `unconfirmed_hours`. A
pay run
is also refused as `already_paid`, `unknown_run`, `not_current`,
`other_period` or `would_drop` when calculated, as `not_waiting`, `changed`
or `own_entry` when approved (`unanswered` where `overpaid` does not name exactly those people, `marked_paid` for `not-paid` where the replaced run is
marked paid), and as `not_a_draft` when thrown away. None of these calls changes anything when sent again:
`GET api/pay-runs` shows whether the first one took.

The `agreement` of the `GET` has `id`, `agreedOn`, `recordedBy` and `recordedAt`, and `replaces` is its `id`. A `POST`
is refused with `unknown_employment`, `already_recorded` (there is one: send `replaces`), `not_current` (`replaces` is
not the current one), `no_agreement` (nothing to withdraw) or `not_yet` (`agreedOn` is after today in the employer's
time zone). Sent twice, it is refused the second time: read the agreement again to see what is on record.

A clerk's permissions are `employees.read`, `hours.read`, `hours.enter`,
`leave.read` and `leave.enter`. An owner also has `hours.approve`,
`leave.approve`, `leave.sensitive`, `people.manage`, `pay.read`, `pay.run` and
`pay.approve`.

The people calls send one record through the checks of the CSV import, under the
signed-in user's name, and are refused with the same words, each with the
`column` it is about.

The two working day calls need `leave.approve`. A pay run reads the answers for
public holidays. `proposal.from` is
`terms` when the terms in force fix the days worked, which answers without
anyone confirming; `history` when they do not, and then `worked` of the last
`weeks` same weekdays had approved hours, approved paid leave or an opening day,
with `working` true for more than half; and `nothing` when there is no such week
to look at. Looking back 13 weeks and taking more than half are this app's
choice, not the Holidays Act's. `answer` is the last one confirmed, with
`reason`, `paySeconds`, `averagePay`, `overtimeSeconds`, `partDay`, `confirmedBy` and `confirmedAt`, or `null`; `working` is that answer,
else the one from the terms, else `null`. An owner confirms or changes an answer
with a reason of one line of at most 200 characters, and `"replaces"` names the
one changed. The reason is counted in characters. Only days before the one
asked about are looked at, so hours worked on a public holiday itself do not
make it a working day (section 12(4)); an earlier holiday that was worked counts
as any other day. A call sent again adds nothing: it is refused as
`already_answered`, or `not_current` for a change, and `GET` shows what is kept.
For a day that would have been worked, `paySeconds` says the hours a public
holiday not worked would have had, in place of any the terms set for that day,
as a time like those of `POST api/hours`, from `"60"` to `"86400"`,
and `averagePay` that average daily pay is paid for it, not worked, instead of the
rate. `overtimeSeconds` says the overtime hours it would have had, paid at the
overtime rate, as a string like `paySeconds`; `0` says it would have had none.
It is from `"0"` to `"86400"`, and no more than 24 hours together with `paySeconds` where that is given; else
`bad_hours`. A pay run also refuses a day of more than 24 hours with its
overtime. It is taken only where `working` is `true`, else `not_working`, and is
refused with `averagePay` as `average_has_overtime`. A pay run, not this call,
refuses it where the terms of the day give no overtime rate. A change states the
whole answer: what it leaves out is not carried over.
`partDay` of the call says how the rest of a day is paid that was partly worked
before the person went home sick: `sick-day` counts a day of sick leave and pays
up to relevant daily pay, `paid` pays the same without taking leave, and `unpaid`
pays only the hours worked. Another word answers `unknown_choice`, and it is
taken only where `working` is `true`. A pay run refuses such a day until it is
answered. `partWorked` of `GET` is `null` unless hours worked and sick leave are
both on record for the day, approved or not; else it is `{"sickDay": boolean}`,
`true` where a day of sick leave is left to take. A `POST` with `partDay` for
any other day answers `not_part_day`, and `sick-day` with none left
`no_sick_day`. A run checks the balance again. The
export of working days gives the word in its last column, and `GET api/leave`
gives it as `partDay` on that day's sick leave, only to who may approve leave.
A `paySeconds` that is not such a string answers `bad_request`. `averagePay`
is taken for any day that would have been worked: a pay run, not this call,
refuses it for a holiday that was worked.
The other refusals are `unknown_employment`, `not_employed`, `before_switch`,
`not_working`, `bad_hours`, `not_whole_minutes` and `bad_reason`; all answer 400 as above, with the code in `error.details`. Where employer and employee cannot agree, record nothing.

`POST` and `DELETE` need the origin in `Origin` and
`Content-Type: application/json`. A refusal answers
`{"error":{"code","message","requestId"}}`: 401 when not signed in, 403 for a
missing permission or another origin, 404 for any other call under `/api`, and
429 with `Retry-After` when asked too often. No answer under `/api` may be
cached. Any other `GET` gets a built file or the first page.

| Setting | Value |
|---|---|
| `PAYROLL_NZ_WEB_ORIGIN` | the address people use, such as `https://pay.example`, with no path |
| `PAYROLL_NZ_WEB_LISTEN` | address and port to listen on, such as `0.0.0.0:8443` |
| `PAYROLL_NZ_WEB_CERT`, `PAYROLL_NZ_WEB_KEY` | files with the certificate browsers see and its key |
| `PAYROLL_NZ_WEB_ROOT` | the folder with the built pages, `dist/apps/payroll-nz-web` |
| `PAYROLL_NZ_SIGNIN_<NAME>_ISSUER`, `_CLIENT_ID`, `_CLIENT_SECRET_FILE`, `_TENANTS`, `_LABEL` | each provider named in `PAYROLL_NZ_SIGNIN_PROVIDERS` |

The limits, the session times and the settings for a proxy are those of the
[accounting server](../../docs/operator/browser-interface.md) with `PAYROLL_NZ` as the
prefix. `PAYROLL_NZ_WEB_CSV_BYTES` is not used.

## Hours

The hours of a day are ordinary and overtime, up to 24 together, entered once
the day is worked, inside the employment and from the switch date on. A record
is never changed: a correction replaces it and waits for approval again, and a
correction to no hours takes the day away. Approving several records takes all
or none. The functions in `src/hours/` check the user's permission and the
rules above; the web server calls them for the hours page, and no command does.

## Leave

Leave is a day of an employment, its kind and its hours, and may be entered
ahead. It is kept, corrected and approved as hours are, with one leave record a
day. Family violence leave is entered, corrected and approved by a user who may
see sensitive leave; anyone else is shown only that the day is for an owner to
sort out. The functions are in `src/leave-days/`; the web server calls them for
the leave page, and no command does.

Every pay run is judged on the adult minimum wage, so for the minimum wage a
corrected date of birth is checked against age 16 only; KiwiSaver reads the
employer contribution ages in force on the pay date. No pay run takes the
starting-out or training wage yet, though the library does. Whoever adds them to a pay run must make that
check read 18 and 20 again for those pays. Clause 3 of the Minimum Wage Order
2026 sets different conditions for 16 and 17 year olds with under 6 months with
this employer and for 18 and 19 year olds coming off a benefit, so 18 matters
for those pays, also when somebody turns 18 while on that wage.

## What the pages show

`src/views/` works out what two pages show: the hours of a week, and
eight weeks of leave. Each is a plain function of the records, the employments
and the user looking, saying what that user may enter, correct and approve. It
only decides what to offer: the functions that keep a record check again. The
pages are in `apps/payroll-nz-web`.

## What a pay run works out

A run takes one pay cycle, its whole period and its pay date. It can be asked for
from the period’s last day on, and works out each employment from the approved
hours, the terms and the declarations: the tax code from the latest one received
by the pay date, the KiwiSaver rate from the latest one received before the day
the run is worked out. An hourly employment with no hours in the period is not paid, and
the run lists it, so that whoever approves the run sees who is left out. The run
is refused as a whole, saying why and, where it is one person’s case, who, while
anything in it
is waiting for approval or is not worked out yet: pay other than by
the hour and hours that are not whole minutes. It takes no other deductions.
The employer’s KiwiSaver contribution is worked out on top
of the pay: terms cannot yet say that it is included.

Whoever asks for the run may
leave out a person it cannot work out, though not one whose hours or leave wait
for approval. The run then holds no pay for them, records why
(`pay_run_left_out`), and whoever approves it confirms each by employment. What
they were paid for that period is not on record until it is recorded as below, so annual holidays (s 21),
average daily pay (s 9A) and final pay (ss 23 to 25) are refused while the
earnings they look back over reach into it. Relevant daily pay (s 9) looks back
over no period and is worked out. An annual or alternative holiday entered in a
left-out period is counted by no run, so that balance is refused too. A public
holiday in such a period refuses final pay, because an alternative holiday
earned by working it (s 56) is on no record.

`POST /api/pay-runs/paid-elsewhere` (`pay.run`) records what someone was paid
for a period an approved run left them out of: `id` of that run, `employment`,
`replaces` (the record being corrected, or `null`), `paidOn`, `lines` (`kind`,
`amount`, `contractual`, `regular`), `days` (`date`, `day` of `worked` or
`paid-leave`, `hoursHundredths`), `leave` (`date`, `kind`), `publicHolidays`
(`date`, `worked`, `alternativeOwed`) and `anniversaryDay` (the same three, or
`null` for none in the period). `paidOn` is from the start of the period
to today, by the employer's time zone. `publicHolidays` takes every public
holiday in the period other than the regional anniversary day, which goes in
`anniversaryDay`; while either is missing final pay stays refused. A holiday
marked `worked` is among `days` as `worked`, and one marked not worked is not.
`days` and `leave` between
them take every day of the period with hours or leave on record, or what looks
back over that day stays refused. `amount` is dollars as a
string, such as `"450.00"`, up to `9999999.99`. There are at most 50 lines, 62 days, 31 days of leave and 10
public holidays, and at least one amount above zero that is not a
`reimbursement` or `employer-superannuation`. A line's `kind` is
`time-worked`, `paid-leave`, `other-pay`, `reimbursement`,
`employer-superannuation`, `acc-weekly-compensation` or `cash-up`; `contractual`
says the employment agreement requires it, `regular` that it is a regular part of
the pay. A day's `hoursHundredths` is from 1 to 2400 (800 is 8 hours), and hours worked
and on paid leave of one date come to 2400 at most. A leave
`kind` is `annual`, `sick`, `bereavement`, `family-violence` or
`alternative`. The answer is the record's `id`; the same record sent again, its lists in
any order, gives the same `id`. Keep it: `replaces` names it. It is also in
the file export, table `pay_elsewhere`. `GET api/pay-runs/paid-elsewhere?id=&employment=`
(needs `pay.run`) gives the page `from`, `to`, `today`,
`holidays` (the national public holidays' dates; the regional anniversary day is
not among them, and the `POST` takes it as `anniversaryDay`), `onRecord` (`date`, `kind` `hours` or `leave`, `leave` and
`hoursHundredths`) and `current`, which is null where nothing was ever recorded
and has `record: null` after it was taken back. There each line's `amount` is
money (`minor` cents and `currency`), not the dollars string that is sent. It is refused as `not_left_out` (never left out, or since paid),
`invalid_record` or `not_current`. Records are never changed: the newest one for
a period counts. It books and files nothing.

A record made by mistake is taken back by sending `id`, `employment`,
`replaces` (that record's id) and `takeBack: true`. It is kept, the newest
record for the period then says nothing was paid elsewhere, and a run that had
left the person out as paid another way no longer says so.

`terms import` holds back a row not paid by the hour, naming it, when the person
has no hourly terms on record or in the file. A change from hourly pay goes in.
The command still ends well, and its last line says how many rows did not go in.

Overtime hours are paid at the `overtime_rate` of the terms in force on the
day, on a payslip line of their own; a run with overtime on a day whose terms
give none is refused: import terms that give one, dated after those on record and
no later than that day. On a public holiday worked, overtime is paid at time and a
half of that rate. A day of paid leave or a public holiday not worked takes the
hours of the work pattern at the ordinary rate, and with them the overtime the
answer about that day says the person would have worked, at the overtime rate:
section 9 of the Holidays Act puts it into relevant daily pay, and the app cannot
know it.

### Public holidays

The national holidays of the period are paid without a leave entry. Whether one
would otherwise be a working day comes from the answer on record, else from the
work pattern of the terms; a holiday on a weekend that would not is observed on
the following weekday. With neither, the run is refused and names the day. A day
not worked that would have been is paid the hours the pattern sets for it at the
rate (relevant daily pay); where the pattern sets none, someone has first to say
the day's hours with the answer, and may there choose average daily pay (section
9A) in place of the rate for a day not worked; a holiday that was worked with that
choice on record is refused. A day worked is paid its approved hours
at time and a half, and earns an alternative holiday where it would otherwise have
been worked. Penal rates are not kept, so none is compared. A person employed only
for public holidays, who earns no alternative holiday, is not told apart. The run
keeps the dates that earned one.

Average daily pay is the gross earnings of the 364 days before the run's first
day, or since the employment started, divided by the days in them worked or on
paid leave. A pay period with pay in that year that began before it counts whole,
its pay and its days. Before the switch both come from the opening pay and days, after it
from approved runs and their hours and leave. The run is refused, naming the gap,
where the opening pay is missing, a pay period of it with wages has no days, or
hours or leave since then are in no approved run. The days brought over for a
period are taken as all of them: with some left out, the average comes out high.

### Leave taken

Sick, bereavement, family violence and alternative days are paid for each day
that would otherwise have been worked, decided as for a public holiday, at
relevant daily pay, or average daily pay where the answer on record chooses it. A
day that would not have been worked is paid nothing and uses no leave. A public
holiday is paid as one, whatever leave is entered on it. A payslip calls sick,
bereavement and family violence leave all `Paid leave`, and shows no balance.

Balances are what the opening leave brought over, plus what approved runs of
any other period earned, less what they paid. Sick leave is earned as the Act sets out from the last day it
was earned before the switch. Family violence leave is counted from the switch
only: it is not in the opening leave, so what was taken before is not seen.
Bereavement leave is paid as the owner approved it, after six months: the app
does not count bereavements (section 70). Leave beyond the balance or before it
is earned refuses the run, as do hours worked on a day of leave, leave for less
than the day's hours, leave in an employment that continues another, and part of
a day of sick leave brought over.

Sick leave on a day partly worked is the exception, once the answer on record says
how the rest is paid (`partDay` above). The hours worked are paid as hours, and a
leave line pays relevant daily pay, or average daily pay, less those hours, at
least nothing; `unpaid` pays nothing on it. Only `sick-day` uses a day of leave.
The leave's own hours are not used. A day with the hours of a whole day worked
refuses the run. The Act counts sick leave in days (section 65) and pays it per
day (section 71); counting a part day as one is for employer and employee to
agree.

### Annual holidays

Each day of annual holidays that would otherwise have been worked is one day of
leave; a public holiday among them is paid as a public holiday. Four weeks are
earned at each anniversary, counted in the days of the agreed week of the terms
(`week_days`), on top of what the opening leave brought over. A run is refused
for days beyond that: holidays in advance are not worked out. It is refused too
once the agreed week has had different numbers of days.

The pay is worked out as section 21 sets out, from the pay of the 364 days before
the period (52 pays of a weekly payroll), or since the employment started, which
have to be on record in full.
Ordinary weekly pay is the agreed week at the rate where the terms give both
`week_days` and `day_hours`, else that of the last four weeks. Overtime counts
in ordinary weekly pay only where it is a regular part of pay (section 8(1)),
which the app cannot judge. So where overtime was paid in the four weeks to the
end of the last pay period, or in that period if it is longer, it takes the
greater of the agreed week and the four-week figure, a method the Act does not
give. Overtime paid before the switch is not seen. The days share
the amount equally, the last one taking what does not
divide.

A run is refused unless the agreement under section 27(1)(a) is on record, made
by the first day of the holidays. It is also refused for any unpaid leave on
record, for leave in an employment that continues another, for part days, and
for a period longer than four weeks where no hours are agreed or overtime was
paid lately.

Days of annual holidays with no working day between them that is not a public
holiday are one holiday, also when another run paid some of them. A break of more
than two weeks is not looked into. Section 21(2) takes both weekly figures at
the start of a holiday, so the later run works the whole holiday out from the
pay, the terms and the pay period of its start, and pays what that comes to
less what the earlier runs paid. Its payslip line says the day it was worked out
as at. A run for the start of a holiday whose later days are paid already is
refused, and so is one where more has been paid than the whole now comes to.
Where the later days were paid first, take them off the record and replace that
run, approve the earlier one, then put them back and replace the later run again.

## Final pay

The run of the period in which an employment ends works out its final pay with
the ordinary pay of the days up to the end. `src/runs/final-pay.ts` gathers what
`finalHolidayPay` of the library needs, and each amount is an extra pay line,
taxed as paid at the end of employment from the last two pays of approved runs,
without their own extra pay. The choices made here:

- Untaken holidays are counted as for leave: the opening balance, four agreed
  weeks for each anniversary up to the day after the end, less the days paid.
- Public holidays within them are placed by the work pattern in the terms.
- An alternative holiday is paid as the last working day up to the end.
- The pay of a period in which holidays came due counts towards the 8% in the
  share of its days worked or on paid leave from that day on, or of its calendar
  days where none are on record.

It is refused for an employment that continues an earlier one, with unpaid leave
on record, with hours or leave dated after the end, with a part day of
alternative holiday, with holidays left and no work pattern, with holidays left
and a pay period longer than four weeks where no hours are agreed or overtime was
paid lately, without the pay on
record back to the day holidays last came due, and with fewer than two earlier
pays for someone employed before the switch, or none for someone employed before
the period.

## Terms that change within a period

Each day is paid on the terms dated on or before it: hours at that rate, and a
public holiday or a day of leave as that day. Annual holidays take the terms of
their first day. A run is refused where the pay cycle changes within the period,
and where no terms are on record for its start.

## A pay run on record

A run is calculated and approved by owners, on the web pages; no command does.
It is stored with each pay as worked
out and the hours and unpaid leave it was worked out from, and is never changed.
It is never removed either, except a correction of an approved run that is not
approved yet: that draft is removed when it is thrown away or calculated again.

- Nobody is paid twice for days that another run covers.
- A correction is a new run, for the same pay cycle and period, that names the
  one it replaces. It has to pay everyone the old one paid. Someone whose last day
is before the period is in it with a pay of nothing, and it is refused while
hours or leave are recorded for them after that day. A correction to 0 hours is taken for a day outside the employment,
so that such a day can be taken off; nothing else is. It holds the whole
  pay for the period, not the difference from the old one.
- An approved run is replaced only when its correction is approved. Until then it
  is the run for those days: the correction counts in no later average and no
  journal is made of it.
- A run is approved only as long as working it out again, as on the day it was
  calculated, gives the same pay. If hours, leave, terms or declarations have
  changed, it is calculated again.
- Whoever calculated a run does not approve it while another linked user can.

A person with `pay.run` marks an approved run paid or filed with Inland Revenue,
on a date no later than today where the employer is. Every change is a new row of
`pay_run_marks`, so a date taken back stays on record. `GET api/pay-run` gives
the run’s own dates as `marks` and the nearest ones of the approved runs it
replaces as `earlier`: for `paid` and `filed` each `{"on","direct"}`, or `null`
where none of them has a date. `direct` says whether the date is of the run it
corrects and not of an older one. The export of pays has both dates. Payroll only
keeps the dates: paying and filing belong to the plugins of ADR 0012.

## The journal of a pay run

`src/journal` hands the totals of each approved run to the accounting system as
`magntre.payroll.v1` sets it out: amounts by role, with no field about a person.
The totals of a run that pays one person are that person's pay. What
is sent is kept before it leaves and is repeated unchanged until the answer is
`BOOKED` or `REFUSED`, and each new answer is added to the record. A correction
names the latest earlier posting that accounting saved and did not refuse. A run
corrected before it was sent goes first all the same, so what accounting gets
does not depend on when the sender ran.

The id accounting gets follows from the tenant, the pay frequency, the period and
the number of the run among those of that period that were approved, so a run
lost in a restore and calculated again gets the id it had. Accounting books the
same id once and refuses it with other amounts. `journal lost --tenant T --run ID`
then records that accounting holds a lost run, and this one gets the next number
and replaces it. Until then a correction of it waits.

The totals are kept when a run is approved. `journal keep --tenant T` keeps them
for runs approved by an earlier version, and `setup` runs it.

`journal run --tenant T` sends what is due, then looks again every minute until it
is stopped. It goes on while the core or accounting cannot be reached, and says a
thing once until it changes. Give it the database user `payroll_nz_sender`, which
reads run ids and dates, the kept totals and the answers, and no name, rate,
hours or leave.

`journal again --tenant T --since YYYY-MM-DD` is for books that were restored to
an older point. It sends again, with the same id and content, the runs answered
`BOOKED` on that day or a later one, by New Zealand's calendar, and ahead of a
correction the run it replaces, booked or not. It records no answer. It exits non-zero until every one of them answers `BOOKED`. Follow
[the steps for a restore](../../deploy/payroll-nz/README.md#beside-accounting),
which stop the sender first.

`journal send --tenant T` sends what is due once and says what was answered,
without amounts. A run refused as `BEFORE_OPENING` is not sent again. A refused run is reported
by every run of the command until a correction of it is approved. It ends with
exit code 2 when a run needs a person: held, refused, or not saved. A booked
date that is not the pay date is shown. It reaches the core and accounting with
CNSA 2.0 TLS only, with a token of the core for `accounting.payroll`:

| Variable | Value |
|---|---|
| `PAYROLL_NZ_CORE_ADDRESS`, `PAYROLL_NZ_CORE_CA` | the core's address, and the file of its certificate authority |
| `PAYROLL_NZ_CORE_SECRET_FILE` | the file with payroll's client secret |
| `PAYROLL_NZ_ACCOUNTING_ADDRESS`, `PAYROLL_NZ_ACCOUNTING_CA` | the same two for accounting |

The core has to allow payroll as a caller of the target `accounting` with the
scope `accounting.payroll` for the tenant. An installation
[beside accounting](../../deploy/payroll-nz/README.md#beside-accounting) runs
`journal run` as the service `sender`.

The page of a run says when accounting has answered it `SAVED` or `HELD`: it
has the run and has not booked it yet.

## Comparing past pay runs

`compare.sh <folder>` works out past pays again with `libs/payroll-nz` and shows
where they differ from what was paid.

    apps/payroll-nz/compare.sh ~/past-pays

The folder holds `.csv` files and must be outside every repository. The command
runs in the Node image of `compose.yaml` with no network and read-only mounts,
and writes nothing but its report. The report names a file by its place in
name order, a row by its number, and a field with the expected amount and ours.
It never prints a file name, a column of yours or the text of a cell. The
amounts it does print are still pay data: keep them out of the repository, and
report a difference as an invented case that shows it.

One row is one pay of one person for one pay period, with these columns. Other
columns are not read.

| Column | Value |
|---|---|
| `pay_date` | YYYY-MM-DD |
| `frequency` | `weekly`, `fortnightly`, `four-weekly` or `monthly` |
| `tax_code` | as on the IR330, such as `M` or `ME SL` |
| `gross` | pay for the period, without extra pays |
| `paye`, `student_loan` | what was deducted; `paye` is required on every row, `0` where none |
| `kiwisaver_rate` | `3`, `3.5`, `4`, `6`, `8`, `10`, `none` for no deduction, or empty for the default |
| `kiwisaver_employee`, `kiwisaver_employer` | what was deducted and contributed |
| `born_on` | YYYY-MM-DD; empty means of an age the employer contributes for |
| `esct` | the tax on the employer contribution |
| `esct_rate` or `esct_threshold` | the rate used, or the ESCT threshold amount |

The report says which of these columns a file does not have. It ends with a
failure status on a difference, on a row it could not compare or with no amount,
and on an entry in the folder that is not a `.csv` file, other than `.DS_Store`.

Amounts are digits with at most two decimals. An empty amount is not compared.
`gross` is the base for both KiwiSaver amounts, and the contribution is on top
of it. A rate of `3` means a temporary reduction that the employer follows.
Extra pays, certificate rates (STC) and pays from before 1 April 2026 are not
compared.

### Annual holiday pay

A file with a `leave_days` column is the pay history of one person, one row per
pay period, and only its holiday pay is compared. It has these columns, which
mean what is said here and not what the table above says.

| Column | Value |
|---|---|
| `period_start`, `period_end` | YYYY-MM-DD |
| `gross` | all gross earnings of the period, holiday pay and extra pays included |
| `leave_days`, `leave_pay` | annual holidays paid in the period, part days as 2.5, and what was paid; empty on other rows |
| `employed_since` | YYYY-MM-DD, on rows with leave |
| `days_in_week` | days in the agreed working week, on rows with leave |
| `ordinary_weekly_pay` | the ordinary weekly pay, on rows with leave; the holiday is paid on the higher of it and the average |

Each holiday is worked out from the periods before its own, which must run
unbroken over the last 12 months, or since employment began. A period counts when
it starts inside those 12 months, or holds the day employment began within them. Unless they reach back to the day employment
began, they must cover at least 52 weeks. Leave `paye`, `student_loan`,
`kiwisaver_employee`, `kiwisaver_employer` and `esct` out: in this file they count
as not compared, and the run fails. No unpaid leave is assumed in them: a difference
on a year with unpaid leave may be only that.
