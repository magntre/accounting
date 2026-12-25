# 0012. Earlier years and their files

Status: accepted, 2026-12-26.

## Context

A business brings years from before its opening date. Reports compare with them,
but they were never booked here, and the files they came from have to be there
when a figure is questioned.

## Decision

- Earlier years are kept in tables of accounting's own database, read only by
  reports. Nothing is sent to the ledger, and no entry, tax row, due or document
  is made from them.
- Each imported file is kept byte for byte in the database, in a table of its
  own beside the import, with its SHA-256. It is at most 20 MiB. The table has
  the forced row security of every tenant table.
- A file whose debits and credits differ is refused.
- An import is never edited or removed. A wrong one is withdrawn, once, and the
  year is loaded again.

## Consequences

Backups grow by every file imported, and by the lines of each ledger. Lists
never read the files, so moving them to a store for attachments later changes
one table. A file that holds another business's data stays until a command that
purges it exists.
