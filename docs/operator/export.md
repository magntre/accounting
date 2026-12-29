# Export everything

The export is one zip file with everything the business owns, to keep or to move
elsewhere. Tried on commit `4f880071`, 2026-12-26.

## Write the export

The export is written into a folder of the server, so it takes the longer form of
the `books` command under [Books](../../deploy/README.md#books), with the folder
mounted. `<folder>` is the full path of a folder that exists and that the
container's user (uid 1000) can write to, and `<tenant>` is the id in
`$MAGNTRE_HOME/tenant`. `books` is written twice after the options: first the
service, then the first word of the command's name.

For example, `mkdir /srv/export && chown 1000 /srv/export` makes such a folder.
Without the `chown` the export says which user may not write there, and writes
nothing. The file names the commit `./deploy/setup` last built accounting from, as
`commit` in `manifest.json`, and [a restore](restore.md) needs that release. If
git could not tell `setup` the commit, note it with the file yourself. `-dirty`
after it means the checkout had changes of its own.

```sh
docker compose -p magntre --env-file "$MAGNTRE_HOME/images.env" -f deploy/compose.yaml \
  run --rm -T -v <folder>:/export books books export --tenant <tenant> --out /export/books.zip
```

## What is in the file

`books export` writes a zip of CSV files of
every table the business owns, and `manifest.json`, which gives the `format` of
the archive (2), the `commit` accounting was built from (left out when that is
not known), when it `began`, the last `migration` of the database (a name such as `0001_books.sql`; they are
numbered in the order they ran), under `tables` each table's number of `rows`,
its `columns` with their `name` and database `type`, and its `files` with their `name`, `sha256` and `bytes`, and under `leftOut` the
tables not exported: sessions, sign-in codes, authenticators and assistant tokens. Of the proposals an assistant
prepared, only confirmed ones are exported. A table's file is named by its own
hash, and one table can have several, each with the heading row, to be read in
the order listed. `format` is the version of this layout of files and manifest,
not of the tables. It goes up when a reader can rely on something new: 2 promises `migration`, `columns`, `empty` and
`literal`, with the CSV files written as in 1. Another new key or folder does not change it, and a reader passes over
those it does not know. Columns are those of the database, may change from one version
of accounting to the next, and are to be read by their headings. Each file the
books keep is in `files/`, unchanged, named by its SHA-256 and its type, and
listed under `files`; the table `files` gives its name, and `file_links` what it
is joined to. That table has no `content` column: the bytes are the file in `files/` with the row's `sha256`.

The CSV is UTF-8 without a byte order mark, with CRLF after every row; a value
with a comma, a double quote or a line break is in double quotes, with its own
doubled. It carries no types, so a code such as `0600` looks like a number and is to
be read as text. Values are written as PostgreSQL writes them as text: money in minor units, a
time with its offset, such as `2027-03-31 13:00:00+00`, true and false as `t` and `f`, a kept file as
`\x` and then its bytes in hexadecimal, an absent value as an empty cell. Text that starts with `=`, `+`, `-`, `@`, a tab
or a carriage return has a `'` added before it, so that a spreadsheet does not read it as a formula. Numbers, such as
`-5`, are written as they are, and so is a text that itself started with `'`.

To give back every value of a table exactly, use the lists of its file's entry under `tables` in the manifest (the
files in `plain/` are for reading and have none): by column, the numbers of the rows of that file, counted from 1 after
its heading. An empty cell is an absent value, unless its row is under `empty`:
then it is an empty text. A cell that starts with `'` and then one of the characters above loses that `'`, unless its row
is under `literal`: then the `'` belongs to the value. Either key can be there without the other, and neither is there
when there is nothing to list.

Every table is read from one snapshot of the database, so the export is of one moment,
just after it `began`. An archive past 4 GiB or with more than 65,534 entries is a
ZIP64 archive, which some old unzip programs cannot open. One file in it can be at
most 512 MiB, and so can its list of entries, which is enough for millions of files;
past either, the export fails and says which. Each export is noted in the events as
`exported`, by the name in `--by`, when it starts, whether or not it finishes; the
note is in the file too.

Until it ends, the database cannot clear away rows changed since it started, and
an upgrade that changes a table fails and has to be run again. Do not run the two
together.

The journal is kept by the ledger, so the command needs the [ledger and core settings](database-and-settings.md#settings) that posting
needs, and the grant of `ledger.read`. It reads the journal just before the database, a page at a time, and checks that the
balances of the ledger did not change meanwhile. If they did three times running, if an entry was booked before
the database was read, if the ledger does not answer, or if it gives the same page of an account again or a next page of one account 2,000
times (two million lines at full pages), the command fails and leaves no file. `--without-ledger` writes the export without the journal and the trial
balances, for when the ledger is gone. The manifest says under `ledger` whether they are `included`, and how many
`postingsNotBooked` there are: bookings the books do not show as booked. The journal is what
the ledger holds, so one of them is in it only if the ledger took it and the books have not heard yet.

The whole journal is held in memory while the archive is written: allow about 1 GB of
memory for each million lines of journal. In a trial with invented lines, without a ledger,
500,000 took about 400 MB.

## Keep the file safe

The command creates the file itself, readable by its owner alone, refuses to
overwrite one, and removes it if the export fails or is stopped with `SIGINT` or
`SIGTERM`. A killed process, or a second signal, can leave a part of a file, which does
not open: delete it before running the command again. The
folder must be writable by the image's user, uid 1000, and no one else should be
able to read it. There is no download in the browser interface, so that a stolen
session cannot take everything at once; the CSV of single reports stays there.

The file holds everything: contacts, bank account numbers and transactions, and
users' names and emails. It is not encrypted. Move it off the server only over an
encrypted connection, keep it where the books' owner alone can read it, encrypted,
and remove the copies no longer needed.

## Readable files

The folder `plain/` of the zip holds the same books for a person or another
system: accounts by their code, names in place of ids, amounts with their
decimals. An amount in a currency this release does not know is in minor units,
and its `currency` says so. A file of more than 5,000 rows goes on in
`-part-2`, `-part-3` and so on. A return with figures has a file of its own,
holding what its download holds. A change of it has `-version-2` and so on in
the name, accepted or not: see its status. It is the whole return again, except
for a period filed elsewhere, where it is the change only and says `change only`.
`plain/0-read-me.txt` says what every column holds,
and `manifest.json` lists each under `plain` with its `name`, `rows`, `sha256`
and `bytes`. [A restore](restore.md) reads the tables and the kept files back, and `plain/`
only to compare the trial balances.

The journal is in `plain/7-journal.csv`, every entry of the ledger by date. `plain/8-trial-balances.csv` holds
the balances at the end of each financial year and on the day of the export, added up from that journal; an
entry dated after that day is in the journal only.

| File | Columns |
|---|---|
| `plain/1-accounts.csv` | `code,name,type,used for` |
| `plain/2-contacts.csv` | `name,email,country,address,tax number` |
| `plain/3-unpaid-invoices-and-bills.csv` | `kind,number,contact,date,due date,currency,total,paid,still owed,payments not in the books` |
| `plain/4-bank-transactions.csv` | `account code,account name,date,description,currency,amount,left out because` |
| `plain/5-gst-returns.csv` | `period start,period end,version,status,filed on,requested on,decided on,reference,note` |
| `plain/6-gst-return-<period end>.csv` | `row,box,value,period start,period end,late reason,date,code,net,tax,gross,currency,document kind,number,party,description,entry id,document id,bank line id,late reason given by` |
| `plain/7-journal.csv` | `date,entry,account code,account name,description,contact,document,currency,debit,credit` |
| `plain/8-trial-balances.csv` | `date,account code,account name,currency,debit,credit` |

For example, `plain/3-unpaid-invoices-and-bills.csv` with invented figures:

```csv
kind,number,contact,date,due date,currency,total,paid,still owed,payments not in the books
invoice,INV-7,Example Customer,2027-03-12,2027-04-20,NZD,1150.00,400.00,750.00,0.00
```
