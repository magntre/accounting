import type { PoolClient } from 'pg';
import { writeCsv, type Cell } from '../csv.ts';
import { formatAmount, knownCurrency } from '../money.ts';
import { recordHeader, recordRows } from '../tax/record-csv.ts';
import { recordColumns, recordedReturns, returnOn } from '../tax/record.ts';
import { balanceDays, journalFacts, journalRows, trialBalanceRows } from './journal-file.ts';
import type { JournalLine } from './journal-walk.ts';
import { everyOpenOn } from './owed.ts';

type Row = Record<string, string | string[] | null>;

export type PlainFile = {
  name: string;
  about: string;
  columns: [name: string, meaning: string][];
  values: unknown[];
  query: string;
  row: (row: Row) => Cell[];
};

const ever = '9999-12-31';
const partRows = 5000;

const text = (value: Row[string]) => (value as string | null) ?? '';

function money(minor: bigint, currency: string): Cell {
  return { number: knownCurrency(currency) ? formatAmount(minor, currency) : String(minor) };
}

const unit = (currency: string) => (knownCurrency(currency) ? currency : `${currency} (minor units)`);

export const plainFiles: PlainFile[] = [
  {
    name: 'plain/1-accounts.csv',
    about: 'The chart of accounts: every account that money and records are sorted into.',
    columns: [
      ['code', 'The short number of the account.'],
      ['name', 'Its name.'],
      ['type', 'asset (owned), liability (owed), equity (the owners), income or expense.'],
      ['used for', 'The job the books give this account, such as tax or receivable. Empty for most.'],
    ],
    values: [],
    query: 'SELECT code, name, type, role FROM accounts WHERE tenant_id = $1 ORDER BY code',
    row: ({ code, name, type, role }) => [text(code), text(name), text(type), text(role)],
  },
  {
    name: 'plain/2-contacts.csv',
    about:
      'People and businesses sent by a connected system or typed when a bank line was coded. A name entered only on an invoice or bill is in the file of those.',
    columns: [
      ['name', 'The name.'],
      ['email', 'Email address.'],
      ['country', 'Two-letter country code.'],
      ['address', 'The address lines, separated by commas.'],
      ['tax number', 'Their tax number.'],
    ],
    values: [],
    query: `SELECT name, email, country, address_lines AS address, tax_number AS tax FROM contacts
      WHERE tenant_id = $1 ORDER BY name, source_id`,
    row: ({ name, email, country, address, tax }) => [
      text(name),
      text(email),
      text(country),
      (address as string[]).join(', '),
      text(tax),
    ],
  },
  {
    name: 'plain/3-unpaid-invoices-and-bills.csv',
    about: 'Invoices and bills not fully paid, or with a payment the ledger did not take, counting every payment recorded.',
    columns: [
      ['kind', 'invoice (owed to the business) or bill (the business owes it).'],
      ['number', 'The number on the document.'],
      ['contact', 'Who it is to or from.'],
      ['date', 'The date on the document.'],
      ['due date', 'When it is to be paid by. Empty when not known.'],
      ['currency', 'The currency of the three amounts.'],
      ['total', 'The amount of the document, tax included.'],
      ['paid', 'What has been paid and is in the books.'],
      ['still owed', 'Total less paid. Negative for a credit.'],
      ['payments not in the books', 'Payments of the document that the ledger did not take. They are not in paid.'],
    ],
    values: [ever],
    query: `${everyOpenOn} ORDER BY d.kind DESC, d.party, d.document_date, d.number`,
    row: ({ kind, number, party, date, dueDate, currency, total, paid, notBooked }) => {
      const code = text(currency);
      const [all, done, refused] = [total, paid, notBooked].map((amount) => BigInt(amount as string));
      return [
        text(kind),
        text(number),
        text(party),
        text(date),
        text(dueDate),
        unit(code),
        money(all, code),
        money(done, code),
        money(all - done, code),
        money(refused, code),
      ];
    },
  },
  {
    name: 'plain/4-bank-transactions.csv',
    about: 'Every line of every bank account, oldest first, those that do not count too: see the last column. Lines taken back with their upload, or merged as repeats, are not listed.',
    columns: [
      ['account code', 'The account of the chart that is this bank account.'],
      ['account name', 'The name given to the bank account.'],
      ['date', 'The date the bank gave.'],
      ['description', 'The text the bank gave.'],
      ['currency', 'The currency of the amount.'],
      ['amount', 'Money in is positive, money out is negative.'],
      ['left out because', 'Empty when the line counts. Otherwise why it does not.'],
    ],
    values: [],
    query: `SELECT a.code, b.label, v.line_date::text AS date, v.description, v.currency, v.amount::text AS amount,
        CASE WHEN l.excluded_reason IS NOT NULL THEN l.excluded_reason
          WHEN l.gone_at IS NOT NULL THEN 'the bank feed no longer has it'
          WHEN l.held THEN 'waiting for a decision: it may repeat another line' END AS out
      FROM bank_lines l
      JOIN LATERAL (SELECT * FROM bank_line_versions v WHERE v.tenant_id = l.tenant_id AND v.line_id = l.id
        ORDER BY v.number DESC LIMIT 1) v ON true
      JOIN bank_accounts b ON b.tenant_id = l.tenant_id AND b.id = l.bank_account_id
      JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
      WHERE l.tenant_id = $1 AND l.removed_at IS NULL
      ORDER BY a.code, v.line_date, l.created_at, l.position, l.id`,
    row: ({ code, label, date, description, currency, amount, out }) => [
      text(code),
      text(label),
      text(date),
      text(description),
      unit(text(currency)),
      money(BigInt(amount as string), text(currency)),
      text(out),
    ],
  },
  {
    name: 'plain/5-gst-returns.csv',
    about: 'Every GST return recorded, one line each. A return that was changed has a line for each version.',
    columns: [
      ['period start', 'First day of the period.'],
      ['period end', 'Last day of the period.'],
      ['version', '1 for the return, higher for each change asked for afterwards.'],
      ['status', 'filed, requested, accepted, declined, or external (filed outside these books).'],
      ['filed on', 'The day it was filed.'],
      ['requested on', 'The day the change was asked for.'],
      ['decided on', 'The day the change was accepted or declined.'],
      ['reference', 'The reference noted for it.'],
      ['note', 'The note written with it.'],
    ],
    values: [],
    query: `SELECT ${recordColumns} FROM ${recordedReturns} WHERE r.tenant_id = $1 ORDER BY r.period_end, r.version`,
    row: ({ start, end, version, state, filedOn, requestedOn, decidedOn, reference, note }) =>
      [start, end, String(version), state, filedOn, requestedOn, decidedOn, reference, note].map(text),
  },
];

const meanings: Record<(typeof recordHeader)[number], string> = {
  row: 'What the line holds: a fact of the return (its name), box, entry, or late entry.',
  box: 'The number of the box of the return.',
  value: 'The fact, or the amount in the box.',
  'period start': 'First day of the period, for a late entry the period it belonged to.',
  'period end': 'Last day of that period.',
  'late reason': 'Why an entry of an earlier period is counted here.',
  date: 'The day the entry counts.',
  code: 'The GST code.',
  net: 'Amount without GST.',
  tax: 'The GST.',
  gross: 'Amount with GST.',
  currency: 'The currency of the amounts.',
  'document kind': 'invoice or bill, when the entry is from one.',
  number: 'The number on that document.',
  party: 'Who it is to or from.',
  description: 'The text the bank gave, when the entry is a bank line.',
  'entry id': 'Identifies the entry in the other files of the archive.',
  'document id': 'Identifies the document there.',
  'bank line id': 'Identifies the bank line there.',
};

export const returnFile = {
  name: 'plain/6-gst-return-<period end>.csv',
  about: [
    'One file for each return with figures, with its boxes and every entry counted.',
    'A change asked for later ends in -version-2, and its status says whether it was accepted.',
    'Where its line "change only" says no, it holds the whole return again: do not add it to the earlier one.',
    'Where it says yes, the period was filed outside these books and the file holds the change alone.',
  ].join(' '),
  columns: recordHeader.map((column): [string, string] => [column, meanings[column]]),
};

export const journalFile = {
  name: 'plain/7-journal.csv',
  about: 'Every amount booked, oldest first. Lines with the same entry belong together: their debits equal their credits.',
  columns: [
    ['date', 'The day the entry counts.'],
    ['entry', 'Identifies the entry, as entry id does in the other files.'],
    ['account code', 'The account of the chart.'],
    ['account name', 'Its name.'],
    ['description', 'The text of the bank, the reason given for a journal, or what kind of booking it is.'],
    ['contact', 'Who the documents of the entry are to or from.'],
    ['document', 'The invoices and bills of the entry.'],
    ['currency', 'The currency of the amount.'],
    ['debit', 'The amount, when it is a debit.'],
    ['credit', 'The amount, when it is a credit.'],
  ] as [string, string][],
};

export const trialBalanceFile = {
  name: 'plain/8-trial-balances.csv',
  about:
    'What each account held at the end of each financial year and on the day of the export. Any other day is the journal added up to it. Entries dated after the day of the export are in the journal only.',
  columns: [
    ['date', 'The day the balances are of.'],
    ['account code', 'The account of the chart.'],
    ['account name', 'Its name.'],
    ['currency', 'The currency of the amount.'],
    ['debit', 'The balance, when it is a debit.'],
    ['credit', 'The balance, when it is a credit.'],
  ] as [string, string][],
};

export function readMe(): string {
  const files = [...plainFiles, returnFile, journalFile, trialBalanceFile].map(({ name, about, columns }) =>
    [`${name}`, about, ...columns.map(([column, meaning]) => `  ${column}: ${meaning}`)].join('\n'),
  );
  const about = [
    'These files can be opened in a spreadsheet. Dates are year-month-day.',
    `A file of more than ${partRows} rows goes on in files whose names end in -part-2, -part-3 and so on.`,
    'The other files of this archive hold every record as the database keeps it.',
    'The journal and the trial balances come from the ledger: an export made without it does not have them.',
  ].join('\n');
  return `${[about, ...files].join('\n\n')}\n`;
}

function part(name: string, number: number, columns: [string, string][], rows: Cell[][]) {
  const data = writeCsv(columns.map(([column]) => column), rows);
  const named = number === 1 ? name : name.replace('.csv', `-part-${number}.csv`);
  return { name: named, rows: rows.length, data: Buffer.from(data) };
}

export type Booked = { lines: JournalLine[]; began: Date };

function* parts(name: string, columns: [string, string][], rows: Cell[][]) {
  for (let number = 1; number === 1 || (number - 1) * partRows < rows.length; number += 1) {
    yield part(name, number, columns, rows.slice((number - 1) * partRows, number * partRows));
  }
}

async function* fromLedger(client: PoolClient, tenant: string, { lines, began }: Booked) {
  const { accounts, said, today, history } = await journalFacts(client, tenant, lines, began);
  yield* parts(journalFile.name, journalFile.columns, journalRows(lines, accounts, said, money, unit));
  const first = lines.reduce((day, { posting_date }) => (posting_date < day ? posting_date : day), today);
  const balances = trialBalanceRows(lines, accounts, balanceDays(first, today, history), money, unit);
  yield* parts(trialBalanceFile.name, trialBalanceFile.columns, balances);
}

export async function* plain(
  client: PoolClient,
  tenant: string,
  booked?: Booked,
): AsyncGenerator<{ name: string; rows: number; data: Buffer }> {
  yield { name: 'plain/0-read-me.txt', rows: 0, data: Buffer.from(readMe()) };
  await client.query("SET LOCAL statement_timeout = '5min'");
  for (const { name, columns, values, query, row } of plainFiles) {
    await client.query(`DECLARE readable NO SCROLL CURSOR FOR ${query}`, [tenant, ...values]);
    for (let number = 1; ; number += 1) {
      const { rows } = await client.query<Row>(`FETCH ${partRows} FROM readable`);
      if (number > 1 && !rows.length) break;
      yield part(name, number, columns, rows.map(row));
      if (rows.length < partRows) break;
    }
    await client.query('CLOSE readable');
  }
  const recorded = await client.query<{ id: string; end: string; version: number }>(
    `SELECT id, period_end::text AS "end", version FROM tax_returns
     WHERE tenant_id = $1 AND boxes IS NOT NULL ORDER BY period_end, version`,
    [tenant],
  );
  for (const { id, end, version } of recorded.rows) {
    const record = (await returnOn(client, tenant, id))!;
    const changed = version > 1 ? `-version-${version}` : '';
    const name = returnFile.name.replace('<period end>', `${end}${changed}`);
    const rows = recordRows(record);
    for (let from = 0; from < rows.length; from += partRows)
      yield part(name, from / partRows + 1, returnFile.columns, rows.slice(from, from + partRows));
  }
  if (booked) yield* fromLedger(client, tenant, booked);
}
