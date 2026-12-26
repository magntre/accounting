# 0019. Booking on the first open day

Status: accepted, 2026-12-26

## Context

The ledger refuses an entry dated in a period it has locked. A journal, an undo
or a bank line found later still belongs to the day it happened for GST, and
dating it anew would lose that day.

## Decision

- A posting has a booked date, which is the ledger entry's, and may have a true
  date, which is the day it stands for. The true date is set only when the
  posting is booked later than it.
- Booked later means on the first open day, the day after the lock. It happens
  only when a person names that day, never from a rule, an import or an
  assistant.
- GST due dates and the date a journal shows are the true date. An undo is booked
  on the day the entry it reverses was booked on while that day is open,
  otherwise on the first open day.
- When the two dates fall in different financial years, an item with income or
  expense is said to count in the booked date's year before it is booked.
- Reports of the locked period do not change.

## Consequences

A report to a day before the first open day does not hold what was booked later,
so its difference from the bank statement or the GST return has to be listed
there.
