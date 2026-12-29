import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { BankReconciliation, ReconciliationWhy } from '../../../../libs/api/src/routes.ts';
import type { Day } from '../countries/tax.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { holdingUpTo } from '../menu/refused.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';

export type Mark = { id: string; date: Day; statement: string; books: string; entries: number; lines: string; by: string; at: Date };

export const lastMark = `SELECT r.id, r.day::text AS date, r.statement::text AS statement, r.books::text AS books, r.entries, r.lines, u.name AS by, r.at
  FROM bank_reconciled r
  JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.user_id
  WHERE r.tenant_id = $1 AND r.bank_account_id = $2 AND r.day <= $3
    AND NOT EXISTS (SELECT 1 FROM bank_reconciled_take_backs t WHERE t.tenant_id = r.tenant_id AND t.reconciled_id = r.id)
  ORDER BY r.day DESC, r.at DESC, r.id
  LIMIT 1`;

export function linesUpTo(lines: { id: string; date: Day; amount: bigint; excluded: boolean }[], day: Day): string {
  const held = lines.filter((line) => line.date <= day).map(({ id, date, amount, excluded }) => `${id} ${date} ${amount} ${excluded}`);
  return createHash('sha256').update(held.sort().join('\n')).digest('hex');
}

const unfinished: ReconciliationWhy[] = ['uncoded', 'held', 'waiting', 'refused', 'differs'];

export function unfit(report: BankReconciliation, books: string, day: Day) {
  if (report.date >= day) return { code: 'day_not_reached', message: 'that day has not ended yet' };
  if (!report.statement) return { code: 'no_statement', message: 'type the balance on the statement first' };
  if (report.books.amount !== books) return { code: 'books_changed', message: 'the books changed since you looked: look again' };
  if (report.groups.some(({ why }) => unfinished.includes(why))) return { code: 'not_all_booked', message: 'code and book every bank line up to that day, and correct any entry that differs from its line' };
  if (report.unexplained?.amount !== '0') return { code: 'not_explained', message: 'part of the difference is not explained' };
  return undefined;
}

export type Read = BankReconciliation & { entryCount: number; linesMark: () => string };

export type Asked = { account: string; date: Day; books: string };

export async function recordReconciled(
  database: Database,
  tenant: string,
  { account, date, books }: Asked,
  { by, now, read }: { by: Actor & { user: string }; now: Date; read: () => Promise<Read | Refused> },
): Promise<{ changed: boolean } | Refused> {
  const report = await read();
  if ('refused' in report) return report;
  return database.withTenant(tenant, async (client) => {
    const zone = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    const problem = unfit(report, books, today(zone.rows[0]!.zone, now));
    if (problem) return refused(problem);
    if ((await holdingUpTo(client, tenant, date)).length) return refused({ code: 'unbooked', message: 'a booking up to that day is not in the ledger yet' });
    const mark = report.linesMark();
    await client.query("SET LOCAL lock_timeout = '8s'");
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`bank_reconciled ${tenant} ${account}`]);
    const statement = report.statement!.amount.amount;
    const last = await markOf(client, tenant, account, date);
    if (last && last.date === date && last.statement === statement && last.books === books && last.entries === report.entryCount && last.lines === mark) return { changed: false };
    const id = randomUUID();
    await client.query(
      'INSERT INTO bank_reconciled (tenant_id, id, bank_account_id, day, statement, books, entries, lines, user_id, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
      [tenant, id, account, date, statement, books, report.entryCount, mark, by.user, now],
    );
    await record(client, { tenant, at: now, by, action: 'bank_reconciled', subject: id });
    return { changed: true };
  });
}

export async function markOf(client: PoolClient, tenant: string, account: string, date: Day): Promise<Mark | null> {
  return (await client.query<Mark>(lastMark, [tenant, account, date])).rows.at(0) ?? null;
}

export async function takeBackReconciled(
  database: Database,
  tenant: string,
  id: string,
  { by, now }: { by: Actor & { user: string }; now: Date },
): Promise<{ changed: boolean } | Refused> {
  const missing = refused({ code: 'no_record', message: 'there is no such reconciliation' });
  if (!isUuid(id)) return missing;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query('SELECT 1 FROM bank_reconciled WHERE tenant_id = $1 AND id = $2', [tenant, id]);
    if (!found.rowCount) return missing;
    const taken = await client.query(
      'INSERT INTO bank_reconciled_take_backs (tenant_id, reconciled_id, user_id, at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [tenant, id, by.user, now],
    );
    if (!taken.rowCount) return { changed: false };
    await record(client, { tenant, at: now, by, action: 'bank_reconciled_taken_back', subject: id });
    return { changed: true };
  });
}
