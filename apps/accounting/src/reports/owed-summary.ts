import type { OwedSummary, OwedSummarySide } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import type { Kind } from '../documents/items.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { readPurchases, readSales, type Permission } from '../web/permissions.ts';
import { everyOpenOn } from './owed.ts';

export type Summed = {
  kind: Kind;
  currency: string;
  count: number;
  owing: string;
  overdueCount: number;
  overdue: string;
};

const overdue = `"dueDate"::date < $2 AND total::numeric > paid::numeric`;

export const summedOn = `SELECT kind, currency, count(*)::int AS count, sum(total::numeric - paid::numeric)::text AS owing,
    count(*) FILTER (WHERE ${overdue})::int AS "overdueCount",
    coalesce(sum(total::numeric - paid::numeric) FILTER (WHERE ${overdue}), 0)::text AS overdue
  FROM (${everyOpenOn}) open GROUP BY kind, currency ORDER BY kind, currency`;

export function summarySide(kind: Kind, rows: Summed[]): OwedSummarySide {
  const totals = rows
    .filter((row) => row.kind === kind)
    .map(({ currency, count, owing, overdueCount, overdue }) => ({
      currency,
      decimals: decimalsOf(currency) ?? null,
      owing: { amount: owing, currency },
      count,
      overdue: { amount: overdue, currency },
      overdueCount,
    }));
  return { totals };
}

export function buildOwedSummary(date: string, rows: Summed[], may: (permission: Permission) => boolean): OwedSummary {
  const summary: OwedSummary = { date };
  if (may(readSales)) summary.receivable = summarySide('invoice', rows);
  if (may(readPurchases)) summary.payable = summarySide('bill', rows);
  return summary;
}

export async function owedSummary(
  database: Database,
  tenant: string,
  may: (permission: Permission) => boolean,
  now: Date,
): Promise<OwedSummary | Refused> {
  return database.withTenant(tenant, async (client) => {
    const books = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    if (!books.rows.length) return refused({ code: 'no_books', message: 'the books are not set up' });
    const date = today(books.rows[0]!.zone, now);
    const { rows } = await client.query<Summed>(summedOn, [tenant, date]);
    return buildOwedSummary(date, rows, may);
  });
}
