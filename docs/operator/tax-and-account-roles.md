# Tax registration, account roles and payroll accounts

The commands use `books` and `$MAGNTRE_HOME` as set up under
[Books](../../deploy/README.md#books) for the installation bundle. `<tenant>` is
the id in `$MAGNTRE_HOME/tenant`.

Run `setup` and [import the chart](chart-and-opening-balances.md#import-the-chart)
first: roles and payroll accounts name accounts of the chart by their codes.

## Tax registration and account roles

```sh
books tax set --tenant <tenant> --from 2026-04-01 --basis payments --filing-months 2 --cycle-end 3
books tax show --tenant <tenant>
books accounts role --tenant <tenant> --code 820 --role tax
```

`tax set` registers the books for GST from the date in `--from`, and later
changes the setting from a date. `--filing-months` is 1, 2 or 6. `--cycle-end`
is a month, 1 to 12, in which a taxable period ends. It has to fit the month of
the balance date of the books: with a balance date in March, 2-monthly periods
take an odd month, such as 3 or 5. A setting is never changed, and is removed only with the whole registration. A new
one starts after the latest, and after the last date that tax is booked or a
return is recorded for. The one exception is a change of the filing periods from
the day of registration on the GST page, which may go over booked tax while no
return is recorded and the books are not closed. A change of the filing frequency starts where a
period ends, and its first period is shorter when that day is partway through
one of the new periods. The invoice and hybrid bases, a change of
basis and cancelling a registration are not built yet and are refused.

`tax show` lists the settings, the period that holds today with its due date,
and the tax codes.

The owner can record the first registration on the GST page instead, on the
payments basis, or record there that the business is not registered, and later
change how often it files. Other changes of the setting stay with this command.
The page records a change with `POST /api/tax/filing-period` and takes the last
one back with `POST /api/tax/filing-period/take-back`, both with
`tax.registration.record`. The first takes `filingMonths`, `cycleEndMonth` and
`after`, all strings, and `confirmed`, which must be `true`; `after` is one of
the period ends in `change.ends`, or `registration` for a change from the day of
registration. The second takes `from`, the day in `change.last`. Both refuse any
other field and answer as the first route does; sending either again changes
nothing. They refuse `not_registered`, `books_closed` and `tax_booked`. A change
also refuses `tax_confirm`, `date`, `tax_same` for the periods already filed,
`tax_from` for a start that is not offered, and `filing-months`, `month` or
`not-built` for periods that cannot be worked. A take-back refuses `tax_last`
for anything but the last change, and `tax_joined` for a change saved together
with a balance date: taking back the balance date undoes both.

`POST /api/tax/filing-period/next` (`tax.registration.record`) records nothing.
It takes what a change takes, refuses what a change refuses, and answers
`periods`, the first two periods from the new start as `start` and `end`, and
`due`, the day the first return is due.

`GET /api/tax/registration` (`tax.registration.read`) answers `history`,
`declined`, `unpaidAccount` and `takeBack`, which says that the registration can
still be taken back.

`GET /api/tax/filing-period` (`tax.registration.read`) answers the choices for a
change of the filing periods. In it `ends` lists the period ends a change can
follow, earliest first, and `usual` is the end of the period running today, or
the first offered when that has passed. `fromRegistration` carries `booked`, the
number of entries with booked tax, or is null when a change from registration is
not possible, and `last` is the start day of a change that can be taken back.
Without a registration there is nothing to choose.

`POST /api/tax/registration`
(`tax.registration.record`) takes `from` (a date), `filingMonths` and
`cycleEndMonth`, all as strings. Any other field answers `bad_request` with the
code `field`. It refuses `registered` once there is a registration with other
values (the same values again change nothing), `no_balance_date` until the books
have one, `tax_booked` and `filing-months`, `month` or `date` for a value that
does not fit, and `not-built` where the periods would not end on the balance
date. `POST /api/tax/not-registered` (`tax.registration.decline`) takes no
body. `POST /api/tax/registration/take-back` (`tax.registration.record`) takes
no body and removes the registration with all its settings, while no tax is
booked and no return is recorded;
otherwise it refuses `tax_used`, or `not_registered` where there is none, which
after a lost answer means it was taken back. The
account `GSTUNPAID` stays. All three answer as the first route does.

Registering on the payments basis adds the account `GSTUNPAID`, "GST on unpaid
invoices and bills", with the role `tax_pending`. Nothing is added where an account
has that role already, or has that code: in the second case give the role yourself
with `accounts role`.

`accounts role` says which account of the chart serves a purpose, so an imported
chart keeps its own accounts and their opening balances. `tax` and
`tax_pending` take a liability or asset account, `tax_rounding` an expense or
income account, `receivable` an asset account, `payable` a liability account and
`sales`, where the sales of invoices another system sends are booked, an income
account. For money in other currencies, `fx_clearing` takes an asset or liability
account and `fx_result`, where exchange gains and losses are booked, an expense
or income account. `fx_clearing` is given only to an account without postings.
`transfers`, which [money between your own accounts](bank-accounts-and-coding.md#money-between-your-own-accounts)
goes through, takes an asset or liability account.
`money_held`, for [money held for customers](bank-accounts-and-coding.md#money-held-for-customers),
takes a liability account. A
bank account takes no role. An account has
one role at most. A role has one account, except `gateway_clearing`, which any
number of asset accounts may hold. A role moves to another account only while
the one holding it has no postings. Setting a role an account already has changes
nothing.

An owner can also choose these in the browser, under Settings, Chart of accounts,
all of them but `gateway_clearing`. The choices stand open while one is missing.
Where the account chosen already has entries and the one holding the role has
none, so the choice could not be changed afterwards, the page asks before it
saves. A refusal elsewhere in the browser for a missing role links to that page.
For `transfers`, both that page and a refused transfer offer to add the account
"Money moving between your accounts" and give it the role.

## Payroll accounts

A payroll system sends the totals of a pay run by role, and each role is booked
to an account that the tenant's owner sets under Settings, Payroll accounts, or
the operator sets:

```sh
books payroll-accounts set --tenant <tenant> --role wages --code 477
books payroll-accounts list --tenant <tenant>
```

The roles are `wages`, `employer_retirement`, `tax_payable`,
`employer_contribution_tax_payable`, `retirement_payable`,
`student_loan_payable`, `child_support_payable`, `other_deductions_payable` and
`net_pay_payable`. Several roles may share an account. `wages` and
`employer_retirement` take an expense account, `other_deductions_payable` a
liability, asset or income account, and every other role a liability account.
It cannot be a bank account or an account with a role of its own, and it takes
neither afterwards.
Setting a role again counts from then on; a role cannot be unset.

`listen` takes the runs under the scope `accounting.payroll`
([contract](../../proto/magntre/payroll/v1/payroll.proto),
[why](../adr/0013-the-payroll-journal.md)). A run is saved as sent and never
edited. It is queued for the ledger once every role of it has an account, when it
is sent or sent again. Until then it answers `HELD` with `UNMAPPED_ROLE`, or
`BEFORE_OPENING` when the opening balances set since hold it. A queued run waits
for `outbox run` or `outbox deliver`; one the ledger refuses as locked waits for
a person to book it on the first open day, in the browser under
[refused bookings](routes-accounts-and-bank.md), and answers `SAVED` until then.
A request refused with an error saves
nothing, and says why in `magntre-refusal`. A run sent with `replaces` takes
the place of another: what that one booked is reversed first, on its own date,
and the new entry follows, so the books can show the reversal alone for a while.
A run with no lines only reverses, and is `BOOKED` once the reversal is, or at
once when there was nothing to reverse.
A correction of a booked run whose day has been locked since is booked on the
first open day instead, and the `BOOKED` answer gives the dates used. A
correction with a locked `pay_date`, of a run whose day is open or that is not
booked, waits for a person as above: booking it books the reversal first. The
outbox reads the locked day from the ledger before it sends a reversal, and
passes over one whose locked day it cannot read. A replaced
posting that was not sent yet is not sent, and its run answers `REFUSED` with the
reason `REPLACED` once the replacement is booked. While
one that was sent is not answered, the replacement answers `SAVED` with nothing
queued: once the outbox has the answer, the payroll system's next send queues
it. A run is not reversed by
hand, so set the opening balances before runs are sent: they are refused,
`pay_run_date`, at a date on or after the pay day of a run that is queued or
booked.

`books pay-runs list --tenant <tenant>` lists the runs that are held or not
booked yet, by pay date: the id, the pay date, `HELD` or `SAVED`, and why a held
one is held. A held run is queued when the payroll system sends it again, after
`payroll-accounts set` for one held with `UNMAPPED_ROLE`, and a queued one waits
for the outbox. A run held with `BEFORE_OPENING` is dated on or before the
opening balances and is not booked. `SAVED` with `NOT_POSTED` and the ledger's reason, or with
`CONFLICTED`, will not be booked by waiting. A run answered `REFUSED` is not
listed: its answer is final.

Tried on commit `f874cc0f`, 2026-12-27: the tax, role and payroll account
commands, on empty books. No pay run was sent by a payroll system.

Tried on 2026-12-28: a pay run of two people sent by
[payroll beside accounting](../../deploy/payroll-nz/README.md#beside-accounting),
a correction of it, both while accounting was stopped and after the books were
closed, and a new run dated in the closed period. The amounts in the books were
those of the payslips.
