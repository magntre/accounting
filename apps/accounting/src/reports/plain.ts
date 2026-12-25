import type { PoolClient } from 'pg';
import { writeCsv, type Cell } from '../csv.ts';
import { formatAmount, knownCurrency } from '../money.ts';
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
      'People and businesses sent by a connected system. A name entered only on an invoice or bill is in the file of those.',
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
];

export function readMe(): string {
  const files = plainFiles.map(({ name, about, columns }) =>
    [`${name}`, about, ...columns.map(([column, meaning]) => `  ${column}: ${meaning}`)].join('\n'),
  );
  const about = [
    'These files can be opened in a spreadsheet. Dates are year-month-day.',
    `A file of more than ${partRows} rows goes on in files whose names end in -part-2, -part-3 and so on.`,
    'The other files of this archive hold every record as the database keeps it.',
  ].join('\n');
  return `${[about, ...files].join('\n\n')}\n`;
}

export async function* plain(client: PoolClient, tenant: string): AsyncGenerator<{ name: string; rows: number; data: Buffer }> {
  yield { name: 'plain/0-read-me.txt', rows: 0, data: Buffer.from(readMe()) };
  await client.query("SET LOCAL statement_timeout = '5min'");
  for (const { name, columns, values, query, row } of plainFiles) {
    await client.query(`DECLARE readable NO SCROLL CURSOR FOR ${query}`, [tenant, ...values]);
    for (let part = 1; ; part += 1) {
      const { rows } = await client.query<Row>(`FETCH ${partRows} FROM readable`);
      if (part > 1 && !rows.length) break;
      const data = writeCsv(columns.map(([column]) => column), rows.map(row));
      const named = part === 1 ? name : name.replace('.csv', `-part-${part}.csv`);
      yield { name: named, rows: rows.length, data: Buffer.from(data) };
      if (rows.length < partRows) break;
    }
    await client.query('CLOSE readable');
  }
}
