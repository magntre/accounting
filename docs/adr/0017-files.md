# 0017. Files the books keep

Status: accepted, 2026-12-26

## Context

A purchase has a paper: a PDF or a photo. A person adds it while a bank line is
still to code, to a bill, or to a journal, in any order, and the books have to
keep it for seven years or more.

## Decision

- A file is a record of its own, in the accounting database, with the same row
  level security as the books. No bytes go to the ledger, a log or an error.
- A file is PDF, JPEG or PNG by its first bytes, at most 20 MiB. The same bytes
  are kept once per tenant. Its name is cleaned of paths and control characters.
- A file is never changed or removed. A link joins it to a bank line, a document
  or a journal by hand. A link is only ever marked removed. A link to a bank
  line belongs to the line, not to one coding, so it stays through an undo.
- Each tenant has a quota, a plain setting of 2 GiB by default, and is warned
  from 80%. It was capped at 3 GiB while the export was a ZIP archive without
  ZIP64, which ends at 4 GiB.
- The export holds each file, unchanged, as `files/<sha256>` with the extension
  of its type. The tables of files and links are in it as CSV without the bytes.
- A file is uploaded as the whole body of a request. A refused session,
  permission, origin, type, size or quota answers before the body is read. Two
  uploads at once per tenant and four in all keep them within the server's
  memory. The fourth place goes only to a tenant with no upload running, so two
  tenants cannot shut out the rest. An upload may take longer than other
  requests, and is cut off when it is slower than 64 KiB a second.
- A download is read from the database a MiB at a time, so a slow reader holds
  no whole file in the server.
- A PDF of a bill or an invoice is shown beside it (2026-12-28). The page
  fetches the file, checks its first bytes and frames a blob address of type
  `application/pdf`, so accounting's page policy allows `frame-src blob:`. The blob has
  the page's origin and none of the file route's headers, and the frame has no
  sandbox, which would stop the browser's PDF viewer. So a PDF relies on that
  viewer keeping the file's scripts from the page.

## Consequences

The database grows with the files, and its backup with it. A photo may carry the
place where it was taken, and a PDF may carry a script: both are kept unchanged.
Files are not scanned for malware. Removing a file for good, when the law asks or
its years have passed, is not built.
