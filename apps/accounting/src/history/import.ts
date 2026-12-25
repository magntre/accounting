import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../database/database.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { formatAmount } from '../money.ts';
import { dayAfter, isDate } from '../dates.ts';
import { refused, refusedAll, type Refused } from '../refusal.ts';
import { yearStart, monthOn, type BalanceMonth } from '../reports/years.ts';
import { record } from '../users/events.ts';
import type { Kind, Mapping } from './mapping.ts';
import { readHistory, type Read, type Row, type Skipped, type Year } from './read.ts';

export type Request = {
  kind: Kind;
  yearEnd: string;
  mapping: Mapping;
  written: string;
  by: string;
  now: Date;
  commit: boolean;
};
export type Report = {
  id: string | null;
  business: string | null;
  currency: string;
  startsOn: string;
  endsOn: string;
  read: number;
  kept: number;
  skipped: Skipped[];
  unused: string[];
  unmapped: string[];
  debit: bigint;
  credit: bigint;
};

const chunk = 5000;

class Abandoned extends Error {
  readonly refusal: Refused;

  constructor(refusal: Refused) {
    super('the import is abandoned');
    this.refusal = refusal;
  }
}

export function yearEnding(end: string, history: readonly BalanceMonth[]): { startsOn: string } | undefined {
  if (!isDate(end) || !history.length) return undefined;
  const month = Number(end.slice(5, 7));
  if (!dayAfter(end).endsWith('-01') || monthOn(end, history) !== month) return undefined;
  return { startsOn: yearStart(end, history) };
}

async function yearOf(client: PoolClient, tenant: string, end: string): Promise<(Year & { business: string | null }) | Refused> {
  const books = await client.query<{ name: string | null; currency: string }>(
    'SELECT name, home_currency AS currency FROM books WHERE tenant_id = $1',
    [tenant],
  );
  if (!books.rows.length) return refused({ code: 'no_books', message: 'the books are not set up' });
  const history = await client.query<BalanceMonth>(
    'SELECT starts_on::text AS "startsOn", month AS "balanceMonth" FROM balance_dates WHERE tenant_id = $1 ORDER BY starts_on',
    [tenant],
  );
  const year = yearEnding(end, history.rows);
  if (!year) return refused({ code: 'not_balance_date', message: 'the year ends on a balance date of the books' });
  const opening = await client.query<{ date: string }>(
    `SELECT p.posting_date::text AS date FROM postings p
     WHERE p.tenant_id = $1 AND p.kind = 'opening' AND p.state IN ('pending', 'booked')
       AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')
     ORDER BY p.posting_date LIMIT 1`,
    [tenant],
  );
  if (opening.rows.length && end > opening.rows[0].date) {
    return refused({ code: 'after_opening', message: `the books hold everything after ${opening.rows[0].date}` });
  }
  if (!opening.rows.length) {
    const booked = await client.query<{ date: string | null }>(
      `SELECT min(p.posting_date)::text AS date FROM postings p
       WHERE p.tenant_id = $1 AND p.kind NOT IN ('opening', 'reversal') AND p.state IN ('pending', 'booked', 'conflicted')
         AND NOT EXISTS (SELECT FROM postings r
           WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked'
             AND r.posting_date <= $2)`,
      [tenant, end],
    );
    const { date } = booked.rows[0];
    if (date !== null && end >= date) {
      return refused({ code: 'after_first_entry', message: `the books hold entries from ${date}` });
    }
  }
  const { name, currency } = books.rows[0];
  return { business: name, currency, startsOn: year.startsOn, endsOn: end };
}

export async function importHistory(database: Database, tenant: string, bytes: Uint8Array, request: Request): Promise<Report | Refused> {
  const year = await database.withTenant(tenant, (client) => yearOf(client, tenant, request.yearEnd));
  if ('refused' in year) return year;
  const read = readHistory(bytes, request.mapping, year);
  if ('refused' in read) return read;
  const stored = database.withTenant(tenant, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [tenant]);
    const chart = await client.query<{ id: string; code: string }>('SELECT id, code FROM accounts WHERE tenant_id = $1', [tenant]);
    const ids = new Map(chart.rows.map(({ id, code }) => [code, id]));
    const account = (old: string) => ids.get(request.mapping.accounts.get(old) ?? '');
    const unmapped = [...new Set(read.rows.map((row) => row.account).filter((old) => !account(old)))].sort();
    const live = await client.query<{ id: string }>(
      'SELECT id FROM history_imports WHERE tenant_id = $1 AND kind = $2 AND ends_on = $3 AND withdrawn_at IS NULL',
      [tenant, request.kind, year.endsOn],
    );
    if (live.rows.length) {
      const message = `this year is already imported as ${live.rows[0].id}: withdraw that first only to replace it`;
      return refused({ code: 'already_imported', message });
    }
    const { rows, skipped, unused, debit, credit } = read;
    const report: Report = {
      id: null,
      ...year,
      read: rows.length + skipped.length,
      kept: rows.length,
      skipped,
      unused,
      unmapped,
      debit,
      credit,
    };
    if (!request.commit) return report;
    if (unmapped.length) {
      return refusedAll(unmapped.map((value) => ({ code: 'unmapped_account', message: `no account of the chart for ${value}`, value })));
    }
    if (debit !== credit) {
      const off = formatAmount(debit - credit, year.currency);
      return refused({ code: 'unbalanced', message: `debit and credit differ by ${off}: nothing is stored` });
    }
    const id = await store(client, tenant, bytes, request, year, read, account);
    await lockPostings(client, tenant);
    const still = await yearOf(client, tenant, request.yearEnd);
    if ('refused' in still) throw new Abandoned(still);
    return { ...report, id };
  });
  return stored.catch((error: unknown) => {
    if (error instanceof Abandoned) return error.refusal;
    throw error;
  });
}

async function store(
  client: PoolClient,
  tenant: string,
  bytes: Uint8Array,
  { kind, written, by, now }: Request,
  { startsOn, endsOn }: Year,
  { rows, skipped }: Read,
  account: (old: string) => string | undefined,
): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO history_imports (tenant_id, id, kind, starts_on, ends_on, mapping, rows_read, rows_kept, imported_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [tenant, id, kind, startsOn, endsOn, written, rows.length + skipped.length, rows.length, by, now],
  );
  await client.query('INSERT INTO history_files (tenant_id, import_id, sha256, bytes) VALUES ($1, $2, $3, $4)', [
    tenant,
    id,
    createHash('sha256').update(bytes).digest('hex'),
    Buffer.from(bytes),
  ]);
  if (kind === 'tb') await storeBalances(client, tenant, id, rows, account);
  else await storeLines(client, tenant, id, rows, account);
  await record(client, { tenant, at: now, by: { operator: by }, action: 'history_imported', subject: id });
  return id;
}

export function balancesOf(rows: Row[], account: (old: string) => string | undefined) {
  const sums = new Map<string, bigint>();
  for (const { account: old, debit, credit } of rows) {
    const id = account(old)!;
    sums.set(id, (sums.get(id) ?? 0n) + debit - credit);
  }
  return [...sums].map(([id, net]) => ({ id, debit: net > 0n ? net : 0n, credit: net < 0n ? -net : 0n }));
}

async function storeBalances(
  client: PoolClient,
  tenant: string,
  id: string,
  rows: Row[],
  account: (old: string) => string | undefined,
) {
  const balances = balancesOf(rows, account);
  await client.query(
    `INSERT INTO history_balances (tenant_id, import_id, account_id, debit, credit)
     SELECT $1, $2, * FROM unnest($3::uuid[], $4::bigint[], $5::bigint[])`,
    [tenant, id, balances.map((b) => b.id), balances.map((b) => String(b.debit)), balances.map((b) => String(b.credit))],
  );
}

async function storeLines(
  client: PoolClient,
  tenant: string,
  id: string,
  rows: Row[],
  account: (old: string) => string | undefined,
) {
  for (let from = 0; from < rows.length; from += chunk) {
    const part = rows.slice(from, from + chunk);
    await client.query(
      `INSERT INTO history_lines (tenant_id, import_id, row, line_date, account_id, description, reference, debit, credit)
       SELECT $1, $2, * FROM unnest($3::int[], $4::date[], $5::uuid[], $6::text[], $7::text[], $8::bigint[], $9::bigint[])`,
      [
        tenant,
        id,
        part.map((r) => r.row),
        part.map((r) => r.date),
        part.map((r) => account(r.account)),
        part.map((r) => r.description),
        part.map((r) => r.reference),
        part.map((r) => String(r.debit)),
        part.map((r) => String(r.credit)),
      ],
    );
  }
}

export type Listed = { id: string; kind: Kind; startsOn: string; endsOn: string; rows: number; by: string; withdrawn: boolean };

export function listHistory(database: Database, tenant: string): Promise<Listed[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Listed>(
      `SELECT id, kind, starts_on::text AS "startsOn", ends_on::text AS "endsOn", rows_kept AS rows, imported_by AS by,
         withdrawn_at IS NOT NULL AS withdrawn
       FROM history_imports WHERE tenant_id = $1 ORDER BY ends_on, kind, created_at`,
      [tenant],
    );
    return rows;
  });
}

export async function withdrawHistory(
  database: Database,
  tenant: string,
  id: string,
  { reason, by, now }: { reason: string; by: string; now: Date },
): Promise<Refused | undefined> {
  if (!/^\P{Cc}{1,200}$/u.test(reason)) return refused({ code: 'bad_reason', message: 'a reason is 1 to 200 characters' });
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE history_imports SET withdrawn_at = $3, withdrawn_by = $4, withdrawn_reason = $5
       WHERE tenant_id = $1 AND id::text = $2 AND withdrawn_at IS NULL`,
      [tenant, id, now, by, reason],
    );
    if (!rowCount) return refused({ code: 'no_import', message: 'there is no live import with this id' });
    await record(client, { tenant, at: now, by: { operator: by }, action: 'history_withdrawn', subject: id });
    return undefined;
  });
}
