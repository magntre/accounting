import type { Late } from '../books/first-open-day.ts';
import type { PoolClient } from 'pg';
import type { OpeningGstMoved } from '../../../../libs/api/src/routes.ts';
import { closedThrough } from '../books/closes.ts';
import { planReversal, saveReversal } from '../books/reversal.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { shutOut } from './opening-gst.ts';

const standingMove = `SELECT p.external_id AS key, p.posting_date::text AS date, k.home_currency AS currency,
    max(x.amount)::text AS amount, max(a.code) FILTER (WHERE x.side = 'debit') AS "from",
    max(a.code) FILTER (WHERE x.side = 'credit') AS "to",
    EXISTS (SELECT FROM postings r
      WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state <> 'refused') AS undoing
  FROM postings p
  JOIN books k ON k.tenant_id = p.tenant_id
  JOIN posting_lines x ON x.tenant_id = p.tenant_id AND x.posting_id = p.id
  JOIN accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
  WHERE p.tenant_id = $1 AND p.kind = 'opening' AND p.state = 'booked' AND p.external_id LIKE 'acc:opening-added/%'
    AND NOT EXISTS (SELECT FROM postings r
      WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')
  GROUP BY p.tenant_id, p.id, k.home_currency
  HAVING count(*) = 2 AND count(*) FILTER (WHERE a.role = 'tax_pending') = 1
    AND count(*) FILTER (WHERE a.role IN ('tax', 'opening_balances')) = 1
  ORDER BY substring(p.external_id from '[0-9]+$')::int DESC LIMIT 1`;

type Row = { key: string; date: string; currency: string; amount: string; from: string; to: string; undoing: boolean };

async function standing(client: PoolClient, tenant: string): Promise<OpeningGstMoved | undefined> {
  const row = (await client.query<Row>(standingMove, [tenant])).rows.at(0);
  if (!row || row.undoing) return undefined;
  const { amount, currency, undoing, ...move } = row;
  const closed = await closedThrough(client, tenant);
  return { ...move, amount: { amount, currency }, ...(closed >= move.date && { closed }) };
}

export async function openingGstMoved(database: Database, tenant: string): Promise<OpeningGstMoved | undefined> {
  return database.withTenant(tenant, (client) => standing(client, tenant));
}

function lockedOut(date: string, { lockedThrough }: Late): Refused | undefined {
  if (!lockedThrough || date > lockedThrough) return undefined;
  const message = `the books are locked through ${lockedThrough} and the move is dated ${date}: it cannot be taken back while they are`;
  return refused({ code: 'period_locked', message, value: lockedThrough });
}

export async function takeBackOpeningGst(database: Database, tenant: string, key: string, by: Actor, late: Late = {}): Promise<string | Refused> {
  const original = await planReversal(database, tenant, key);
  if ('refused' in original) return original;
  const stillStands = async (client: PoolClient) => {
    const move = await standing(client, tenant);
    if (move?.key !== key) return refused({ code: 'difference', message: 'this move is not the last one that stands' });
    return shutOut(move) ?? lockedOut(move.date, late);
  };
  const event = { tenant, at: new Date(), by, action: 'undone' as const, subject: original.id };
  return saveReversal(database, tenant, original, (client) => record(client, event), {}, stillStands);
}
