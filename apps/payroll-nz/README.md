# Payroll, New Zealand: comparing past pay runs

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
