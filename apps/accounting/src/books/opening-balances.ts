import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { readCsv, type CsvRow } from '../csv.ts';
import { isTenant, type Database } from '../database/database.ts';
import { dayAfter, earliest, isDate, today } from '../dates.ts';
import { atMost, parseAmount } from '../money.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { openingRows, type OpeningMapping, type Read } from './own-columns.ts';

export const openingFile = { header: ['code', 'debit', 'credit'], maxBytes: 256 * 1024, maxRows: 500 };
export const openingKey = (number: number) => `acc:opening/${number}`;

export type Side = 'debit' | 'credit';
export type OpeningLine = { account: string; side: Side; amount: bigint };
export type Opening = {
  date: string;
  country: string;
  currency: string;
  timeZone: string;
  ledger: string;
  lines: OpeningLine[];
  debits: bigint;
  credits: bigint;
  difference: bigint;
  left?: number[];
  unused?: string[];
};

type Books = { country: string; currency: string; timeZone: string; ledger: string };
type Account = { id: string; code: string; role: string | null; foreignBank?: boolean };

const foreignBank = `EXISTS (SELECT FROM bank_accounts x JOIN books k ON k.tenant_id = x.tenant_id
  WHERE x.tenant_id = a.tenant_id AND x.account_id = a.id AND x.currency <> k.home_currency)`;
const noForeignOpening = 'an opening balance of a foreign currency account is not built yet';

export function judgeDate(date: string, timeZone: string, now: Date): Refusal | undefined {
  if (isDate(date) && date <= today(timeZone, now)) return undefined;
  return { code: 'bad_date', message: `the date must be a date from ${earliest} to today, written YYYY-MM-DD` };
}

export function judgeOpening(rows: CsvRow[], accounts: Account[], currency: string) {
  const problems: Refusal[] = [];
  const lines: OpeningLine[] = [];
  const known = new Map(accounts.map((account) => [account.code, account]));
  const seen = new Set<string>();
  for (const { row, fields } of rows) {
    const bad = (column: string, code: string, message: string) => problems.push({ code, row, column, message });
    const account = known.get(fields.code);
    if (seen.has(fields.code)) {
      const value = account && fields.code;
      const message = value ? `the code ${value} is in the file twice` : 'the code is in the file twice';
      problems.push({ code: 'repeated_code', row, column: 'code', message, value });
    }
    else if (!account) bad('code', 'unknown_account', 'no account has this code');
    seen.add(fields.code);
    const amounts: { side: Side; amount: bigint }[] = [];
    for (const side of ['debit', 'credit'] as const) {
      const amount = fields[side] ? parseAmount(fields[side], currency) : 0n;
      if (amount === undefined) bad(side, 'bad_amount', `an amount is digits with at most the decimals of the currency, ${atMost(currency)}`);
      else if (amount) amounts.push({ side, amount });
    }
    if (amounts.length > 1) bad('credit', 'both_sides', 'a row has a debit or a credit, not both');
    else if (amounts.length && account?.foreignBank) bad('code', 'not-built', noForeignOpening);
    else if (amounts.length && account?.role === 'fx_clearing') {
      bad('code', 'account', 'the fx_clearing account takes no opening balance: it moves only with money in another currency');
    }
    else if (amounts.length && account) lines.push({ account: account.id, ...amounts[0] });
  }
  return { problems, lines };
}

export function balance(lines: OpeningLine[], balancing: string) {
  const total = (side: Side) => lines.reduce((sum, line) => (line.side === side ? sum + line.amount : sum), 0n);
  const debits = total('debit');
  const credits = total('credit');
  const difference = debits - credits;
  if (!difference) return { lines, debits, credits, difference };
  const last: OpeningLine =
    difference > 0n
      ? { account: balancing, side: 'credit', amount: difference }
      : { account: balancing, side: 'debit', amount: -difference };
  return { lines: [...lines, last], debits, credits, difference };
}

export async function planOpening(
  database: Database,
  tenant: string,
  { date, bytes, now, mapping }: { date: string; bytes: Uint8Array; now: Date; mapping?: OpeningMapping },
): Promise<Opening | Refused> {
  if (!isTenant(tenant)) return refused({ code: 'tenant', message: 'the tenant is not a tenant id' });
  const { books, accounts } = await database.withTenant(tenant, async (client) => ({
    books: (
      await client.query<Books>(
        `SELECT country, home_currency AS currency, time_zone AS "timeZone", ledger_id AS ledger
         FROM books WHERE tenant_id = $1`,
        [tenant],
      )
    ).rows[0],
    accounts: (
      await client.query<Account>(
        `SELECT id, code, role, ${foreignBank} AS "foreignBank" FROM accounts a WHERE tenant_id = $1`,
        [tenant],
      )
    ).rows,
  }));
  if (!books) return refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
  const file: Read | Refused = mapping ? openingRows(bytes, mapping, books.currency, openingFile) : readCsv(bytes, openingFile);
  if ('refused' in file) return file;
  const { problems, lines } = judgeOpening(file.rows, accounts, books.currency);
  const dated = judgeDate(date, books.timeZone, now);
  if (dated) problems.unshift(dated);
  if (!problems.length && !lines.length) {
    problems.push({ code: 'nothing_to_book', message: 'the file has no amount to book' });
  }
  if (problems.length) return refused(...problems);
  const clash = await database.withTenant(tenant, async (client) =>
    (await standingOpening(client, tenant)) ? undefined : dateProblem(client, tenant, date),
  );
  if (clash) return refused(clash);
  const balancing = accounts.find(({ role }) => role === 'opening_balances')!.id;
  return { date, ...books, ...balance(lines, balancing), ...(mapping && { left: file.left, unused: file.unused }) };
}

export async function lockPostings(client: PoolClient, tenant: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [tenant]);
}

export async function openingDate(client: PoolClient, tenant: string): Promise<string | undefined> {
  const { rows } = await client.query<{ date: string }>(
    `SELECT posting_date::text AS date FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'opening'
       AND p.state <> 'refused' AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')`,
    [tenant],
  );
  return rows.at(0)?.date;
}

export async function saveOpening(
  database: Database,
  tenant: string,
  opening: Opening,
  by: Actor,
): Promise<string | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const standing = await standingOpening(client, tenant);
    if (standing) return sameOpening(standing, opening);
    const unfitting =
      (await foreignBankProblem(client, tenant, opening.lines)) ?? (await dateProblem(client, tenant, opening.date));
    if (unfitting) return refused(unfitting);
    const earlier = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM postings WHERE tenant_id = $1 AND kind = 'opening' AND state <> 'refused'`,
      [tenant],
    );
    const id = randomUUID();
    const { rowCount } = await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'opening', $3, $4)
       ON CONFLICT (tenant_id, external_id) WHERE state <> 'refused' DO NOTHING`,
      [tenant, id, openingKey(earlier.rows[0].count + 1), opening.date],
    );
    if (!rowCount) throw new Error('the key of the opening entry is taken');
    for (const [position, { account, side, amount }] of opening.lines.entries()) {
      await client.query(
        `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant, id, position + 1, account, side, String(amount), opening.currency],
      );
    }
    await record(client, { tenant, at: new Date(), by, action: 'opening_submitted', subject: id });
    return id;
  });
}

async function dateProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  return (
    (await bankDateProblem(client, tenant, date)) ??
    (await payRunDateProblem(client, tenant, date)) ??
    (await journalDateProblem(client, tenant, date)) ??
    (await historyProblem(client, tenant, date))
  );
}

async function historyProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  const { rows } = await client.query<{ end: string }>(
    `SELECT ends_on::text AS end FROM history_imports
     WHERE tenant_id = $1 AND withdrawn_at IS NULL AND ends_on > $2 ORDER BY ends_on DESC LIMIT 1`,
    [tenant, date],
  );
  if (!rows.length) return undefined;
  const message = `an earlier year is imported up to ${rows[0].end}: withdraw it, or open on or after that day`;
  return { code: 'history_covers', message };
}

async function bankDateProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  const { rows } = await client.query<{ first: string | null }>(
    'SELECT min(first_date)::text AS first FROM bank_accounts WHERE tenant_id = $1',
    [tenant],
  );
  const { first } = rows[0];
  if (!first || dayAfter(date) === first) return undefined;
  const message = `a bank account starts on ${first}, so the opening balances are those at the end of the day before`;
  return { code: 'bank_first_date', message };
}

async function foreignBankProblem(client: PoolClient, tenant: string, lines: OpeningLine[]): Promise<Refusal | undefined> {
  const { rowCount } = await client.query(
    `SELECT FROM accounts a WHERE a.tenant_id = $1 AND a.id = ANY($2::uuid[]) AND ${foreignBank}`,
    [tenant, lines.map(({ account }) => account)],
  );
  return rowCount ? { code: 'not-built', message: noForeignOpening } : undefined;
}

async function payRunDateProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  const { rows } = await client.query<{ first: string | null }>(
    `SELECT min(posting_date)::text AS first FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'pay_run'
       AND p.state <> 'refused' AND p.posting_date <= $2 AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')`,
    [tenant, date],
  );
  const { first } = rows[0]!;
  if (!first) return undefined;
  const message = `a pay run paid on ${first} is in the journal, so the opening balances are those of an earlier day`;
  return { code: 'pay_run_date', message };
}

async function journalDateProblem(client: PoolClient, tenant: string, date: string): Promise<Refusal | undefined> {
  const { rows } = await client.query<{ first: string | null }>(
    `SELECT min(posting_date)::text AS first FROM postings p WHERE p.tenant_id = $1 AND p.kind = 'journal'
       AND p.state <> 'refused' AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')`,
    [tenant],
  );
  const { first } = rows[0];
  if (!first || first > date) return undefined;
  const message = `there is a journal dated ${first}: undo it or date the opening balances before it`;
  return { code: 'journal_before_opening', message };
}

type Standing = { id: string; content: string; reversing: boolean };

async function standingOpening(client: PoolClient, tenant: string): Promise<Standing | undefined> {
  const { rows } = await client.query<Standing>(
    `SELECT p.id, p.posting_date::text || ' ' ||
       string_agg(concat_ws(' ', l.account_id, l.side, l.amount, l.currency), ' ' ORDER BY l.position) AS content,
       EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
         AND (r.state IN ('pending', 'conflicted') OR r.refusal LIKE 'ALREADY_REVERSED%')) AS reversing
     FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
     WHERE p.tenant_id = $1 AND p.kind = 'opening' AND p.state <> 'refused' AND NOT EXISTS (
       SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked'
     ) GROUP BY p.tenant_id, p.id`,
    [tenant],
  );
  return rows[0];
}

function sameOpening(standing: Standing | undefined, opening: Opening): string | Refused {
  if (standing?.reversing) {
    const message = 'the opening entry has a reversal that is not booked: see outbox list';
    return refused({ code: 'reversal_pending', message });
  }
  const given = opening.lines.map(({ account, side, amount }) => `${account} ${side} ${amount} ${opening.currency}`);
  if (standing?.content === `${opening.date} ${given.join(' ')}`) return standing.id;
  return refused({ code: 'opening_exists', message: 'there is an opening entry with another date or other lines' });
}
