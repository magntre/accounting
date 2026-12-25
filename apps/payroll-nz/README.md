# Payroll, New Zealand

## Operator commands

The commands are those of `apps/payroll-nz/src/commands.ts`. There is no deploy
bundle yet, and no interface. The database is `payroll_nz`, on the installation's
server, owned by the role `payroll_nz_migrator`. The role `payroll_nz_server`
owns nothing. Both roles and the database are made by whoever runs the server.

| Command | What it does |
|---|---|
| `migrate` | brings the database up to this release, as its owner |
| `check` | refuses a database or a role that could get round tenant isolation; every command but `migrate` runs it first |
| `setup --tenant T --time-zone Z` | records the employer of a tenant, once |

Running `setup` again with the same values does nothing; with another time zone
it is refused. A wrong tenant or time zone cannot be changed yet. Exit codes: `0`
done, `1` failed, `2` input or settings refused, `3` the check refused the
database.

| Setting | Value |
|---|---|
| `PAYROLL_NZ_DATABASE` | `postgres://payroll_nz_server@host:5432/payroll_nz` |
| `PAYROLL_NZ_MIGRATOR_DATABASE` | the same as the owner, for `migrate` only |
| `…_PASSWORD_FILE` | a file holding the password of either |
| `PAYROLL_NZ_INSECURE_DATABASE_CONNECTION` | `1` turns TLS off, for tests only |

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
