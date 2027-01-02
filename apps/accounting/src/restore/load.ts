import type { ClientBase } from 'pg';
import { columnsOf } from '../../../../libs/database/src/export/tables.ts';
import { balanceDates } from '../books/balance-dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import type { Archive, Value } from './archive.ts';
import type { BalanceMonth } from '../reports/years.ts';

export const loadOrder = [
  'books',
  'contacts',
  'sent_invoices',
  'set_aside_payments',
  'accounts',
  'assistant_clients',
  'balance_dates',
  'bill_repeats',
  'bill_drafts',
  'invoice_drafts',
  'invoice_settings',
  'deliveries',
  'documents',
  'files',
  'held_resolutions',
  'history_imports',
  'pay_runs',
  'postings',
  'tax_declined',
  'tax_registrations',
  'users',
  'refused_dealt',
  'book_closes',
  'bank_accounts',
  'document_lines',
  'credit_notes',
  'credit_lines',
  'document_voids',
  'events',
  'gateways',
  'history_balances',
  'history_files',
  'history_lines',
  'identities',
  'invoice_payments',
  'journals',
  'money_movements',
  'pay_run_lines',
  'payroll_accounts',
  'posting_lines',
  'rates',
  'return_previews',
  'summary_layouts',
  'compare_matchings',
  'supply_information',
  'tax_returns',
  'tax_settings',
  'bank_feeds',
  'bank_pending',
  'bank_uploads',
  'return_decisions',
  'return_withdrawals',
  'bank_lines',
  'assistant_proposals',
  'bank_line_ids',
  'bank_line_versions',
  'file_links',
  'bank_matches',
  'bank_transfers',
  'fixed_assets',
  'fixed_asset_removals',
  'fixed_asset_uses',
  'asset_accounts',
  'asset_year_bookings',
  'money_held',
  'money_held_use',
  'year_end_lines',
  'year_end_removals',
  'year_end_versions',
  'year_end_take_backs',
  'opening_corrections',
  'bank_reconciled',
  'bank_reconciled_take_backs',
  'coding_supply_information',
  'allocations',
  'tax_rows',
  'tax_dues',
  'tax_write_offs',
  'return_items',
];

const guarded = ['posting_lines', 'tax_dues'];
const workedOut: Record<string, string> = { documents: 'settled_on' };

export type NewIds = { books: string; accounts: ReadonlyMap<string, string>; entries: ReadonlyMap<string, string> };
export type Restoring = { tenant: string; operator: string; at: Date; ledger: NewIds | 'rehearse' };
export type Restored = { withoutSignIn: { id: string; name: string; addAgain?: true }[]; someoneCanSignIn: boolean; toBook?: ToBook };
export type Booked = {
  id: string;
  key: string;
  date: string;
  reverses: string | null;
  lines: { account: string; side: 'debit' | 'credit'; amount: string; currency: string }[];
};
export type ToBook = {
  books: { timeZone: string } | undefined;
  accounts: string[];
  chart: { id: string; code: string; name: string }[];
  history: BalanceMonth[];
  entries: Booked[];
  conflicted: { key: string; date: string }[];
  waiting: Booked[];
};

type Row = Record<string, Value | Buffer>;

function booked(ids: ReadonlyMap<string, string>, id: string, what: string): string {
  const found = ids.get(id);
  if (!found) throw new Error(`the ledger has no new id for the ${what} ${id}`);
  return found;
}

async function linkedHere(client: ClientBase, { issuer, subject }: Row): Promise<boolean> {
  await client.query('SELECT set_config($1, $2, true)', ['app.lookup', `${issuer} ${subject}`]);
  const found = await client.query('SELECT FROM identities WHERE issuer = $1 AND subject = $2 AND unlinked_at IS NULL', [issuer, subject]);
  return found.rowCount !== 0;
}

async function rewrite(client: ClientBase, archive: Archive, table: string, row: Row, { tenant, at, ledger }: Restoring): Promise<void> {
  row.tenant_id = tenant;
  if (table === 'files') row.content = await archive.file(String(row.sha256).replace('\\x', ''), String(row.media_type));
  if (table === 'identities' && row.unlinked_at === null && (await linkedHere(client, row))) row.unlinked_at = at.toISOString();
  if (ledger === 'rehearse') return;
  if (table === 'books') row.ledger_id = ledger.books;
  if (table === 'accounts' && row.ledger_account_id !== null) row.ledger_account_id = booked(ledger.accounts, String(row.id), 'account');
  if (table === 'postings' && row.entry_id !== null) {
    row.entry_id = row.state === 'conflicted' ? null : booked(ledger.entries, String(row.id), 'posting');
  }
}

async function insert(client: ClientBase, columns: string[], rows: Row[]): Promise<void> {
  if (!rows.length) return;
  const places = rows.map((_, row) => `(${columns.map((_, column) => `$${row * columns.length + column + 1}`).join(', ')})`);
  await client.query(
    `INSERT INTO staged VALUES ${places.join(', ')}`,
    rows.flatMap((row) => columns.map((column) => row[column])),
  );
}

async function loadTable(client: ClientBase, archive: Archive, table: string, restoring: Restoring): Promise<void> {
  const archived = (await columnsOf(client, table, table === 'files' ? 'content' : undefined)).map(({ name }) => name);
  const columns = [...archived.filter((name) => name !== workedOut[table]), ...(table === 'files' ? ['content'] : [])];
  const list = columns.map((name) => `"${name}"`).join(', ');
  await client.query(`CREATE TEMPORARY TABLE staged ON COMMIT DROP AS SELECT ${list} FROM ${table} WITH NO DATA`);
  for await (const batch of archive.rows(table)) {
    let waiting: Row[] = [];
    for (const values of batch) {
      const row: Row = Object.fromEntries(archived.map((name, at) => [name, values[at]!]));
      await rewrite(client, archive, table, row, restoring);
      waiting.push(row);
      if (table === 'files') {
        await insert(client, columns, waiting);
        waiting = [];
      }
    }
    await insert(client, columns, waiting);
  }
  await client.query(`INSERT INTO ${table} (${list}) OVERRIDING SYSTEM VALUE SELECT ${list} FROM staged`);
  await client.query('DROP TABLE staged');
}

async function moveSequences(client: ClientBase, tenant: string): Promise<void> {
  const { rows } = await client.query<{ table: string; column: string; sequence: string }>(
    `SELECT c.relname AS table, a.attname AS column, pg_get_serial_sequence(c.relname, a.attname) AS sequence
     FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
     WHERE a.attidentity <> '' AND c.relname = ANY ($1)`,
    [loadOrder],
  );
  for (const { table, column, sequence } of rows) {
    await client.query(
      `SELECT setval($1::regclass, loaded.top) FROM
         (SELECT max("${column}") AS top FROM ${table} WHERE tenant_id = $2) AS loaded, ${sequence} AS counter
       WHERE loaded.top >= counter.last_value`,
      [sequence, tenant],
    );
  }
}

const astray = `
  SELECT FROM posting_lines l LEFT JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id
  WHERE l.tenant_id = $1
  GROUP BY l.posting_id, l.currency, p.id, p.state
  HAVING p.id IS NULL OR (p.state <> 'refused' AND sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END) <> 0)
  UNION ALL
  SELECT FROM tax_dues d
  WHERE d.tenant_id = $1 AND NOT EXISTS (SELECT FROM postings p WHERE p.tenant_id = d.tenant_id AND p.id = d.posting_id)
  LIMIT 1`;

async function guard(client: ClientBase, on: boolean): Promise<void> {
  for (const table of guarded) await client.query(`ALTER TABLE ${table} ${on ? 'ENABLE' : 'DISABLE'} TRIGGER together`);
}

async function toBook(client: ClientBase, tenant: string): Promise<ToBook> {
  const all = async <Found extends object>(text: string, ...values: string[]) =>
    (await client.query<Found>(text, [tenant, ...values])).rows;
  const [books] = await all<{ timeZone: string }>('SELECT time_zone AS "timeZone" FROM books WHERE tenant_id = $1');
  const postings = (state: 'booked' | 'pending') =>
    all<Booked>(
      `SELECT p.id, p.external_id AS key, p.posting_date::text AS date, p.reverses_posting_id AS reverses,
         json_agg(json_build_object('account', l.account_id, 'side', l.side, 'amount', l.amount::text,
           'currency', l.currency) ORDER BY l.position) AS lines
       FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
       WHERE p.tenant_id = $1 AND p.state = $2
       GROUP BY p.tenant_id, p.id ORDER BY p.created_at, p.after_posting_id IS NOT NULL, p.id`,
      state,
    );
  const entries = await postings('booked');
  const waiting = await postings('pending');
  const chart = await all<{ id: string; code: string; name: string; opened: boolean }>(
    'SELECT id, code, name, ledger_account_id IS NOT NULL AS opened FROM accounts WHERE tenant_id = $1 ORDER BY code',
  );
  const used = new Set([...entries, ...waiting].flatMap(({ lines }) => lines.map(({ account }) => account)));
  return {
    books,
    accounts: chart.filter(({ id, opened }) => opened || used.has(id)).map(({ id }) => id),
    chart: chart.map(({ id, code, name }) => ({ id, code, name })),
    history: await balanceDates(client, tenant),
    entries,
    conflicted: await all(
      "SELECT external_id AS key, posting_date::text AS date FROM postings WHERE tenant_id = $1 AND state = 'conflicted' ORDER BY posting_date, external_id",
    ),
    waiting,
  };
}

async function load(client: ClientBase, archive: Archive, restoring: Restoring): Promise<Restored | Refused> {
  const { tenant, operator, at } = restoring;
  await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenant]);
  const held = await client.query(loadOrder.map((table) => `SELECT FROM ${table} WHERE tenant_id = $1`).join(' UNION ALL ') + ' LIMIT 1', [
    tenant,
  ]);
  if (held.rowCount) return refused({ code: 'tenant_in_use', message: 'this tenant has records already: restore into a tenant with none' });
  for (const table of loadOrder) {
    if (table === 'posting_lines') await guard(client, false);
    await loadTable(client, archive, table, restoring);
  }
  await guard(client, true);
  if ((await client.query(astray, [tenant])).rowCount) {
    return refused({ code: 'unbalanced', message: 'the archive holds lines that do not balance or have no posting' });
  }
  const armed = await client.query(
    "SELECT FROM pg_trigger WHERE tgname = 'together' AND tgenabled = 'O' AND tgrelid = ANY ($1::regclass[])",
    [guarded],
  );
  if (armed.rowCount !== guarded.length) throw new Error('the rule that lines come with their posting is still off');
  if (restoring.ledger !== 'rehearse') await moveSequences(client, tenant);
  const { rows: users } = await client.query<{ id: string; name: string; linked: boolean; known: boolean }>(
    `SELECT id, name, EXISTS (SELECT FROM identities i WHERE i.tenant_id = u.tenant_id AND i.user_id = u.id AND i.unlinked_at IS NULL) AS linked,
       EXISTS (SELECT FROM identities i WHERE i.tenant_id = u.tenant_id AND i.user_id = u.id) AS known
     FROM users u WHERE tenant_id = $1 AND disabled_at IS NULL ORDER BY name, id`,
    [tenant],
  );
  const withoutSignIn = users
    .filter(({ linked }) => !linked)
    .map(({ id, name, known }) => ({ id, name, ...(!known && { addAgain: true as const }) }));
  await record(client, { tenant, at, by: { operator }, action: 'restored', withoutSignIn: withoutSignIn.length });
  const restored = { withoutSignIn, someoneCanSignIn: withoutSignIn.length < users.length };
  return restoring.ledger === 'rehearse' ? { ...restored, toBook: await toBook(client, tenant) } : restored;
}

export async function loadBooks(client: ClientBase, archive: Archive, restoring: Restoring): Promise<Restored | Refused> {
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '30s'");
    const loaded = await load(client, archive, restoring);
    const keep = restoring.ledger !== 'rehearse' && !('refused' in loaded);
    await client.query(keep ? 'COMMIT' : 'ROLLBACK');
    return loaded;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
