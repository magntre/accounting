import type { PoolClient } from 'pg';
import type { RefusedBookings } from '../../../../libs/api/src/routes.ts';
import { decimalsOf } from '../money.ts';

type Stopped = {
  id: string;
  key: string;
  kind: string;
  date: string;
  state: 'refused' | 'conflicted';
  refusal: string | null;
  line: string | null;
};

const nextAttempt = `CASE WHEN p.kind IN ('bank', 'opening')
  THEN regexp_replace(p.external_id, '[0-9]+$', '') || (substring(p.external_id from '[0-9]+$')::int + 1)
  ELSE p.external_id END`;

const stopped = `(SELECT p.*, ${nextAttempt} AS next_id FROM postings p
    WHERE p.tenant_id = $1 AND p.state IN ('refused', 'conflicted') OFFSET 0) p
  LEFT JOIN bank_matches m ON m.tenant_id = p.tenant_id AND m.posting_id = p.id
  LEFT JOIN bank_lines l ON l.tenant_id = m.tenant_id AND l.id = m.line_id
  WHERE coalesce(p.refusal, '') NOT IN ('ABANDONED', 'REPLACED')
    AND (p.state = 'conflicted' OR l.excluded_reason IS NULL AND l.gone_at IS NULL AND l.removed_at IS NULL)
    AND NOT EXISTS (SELECT FROM postings q WHERE q.tenant_id = $1
      AND q.external_id = ANY(ARRAY[p.external_id, p.next_id]) AND (q.created_at, q.id) > (p.created_at, p.id))`;

const names: Record<string, string> = {
  opening: 'Opening balances',
  reversal: 'Reversal',
  bank: 'Bank line',
  invoice: 'Invoice',
  payment: 'Payment',
  return: 'GST return',
  pay_run: 'Pay run',
  journal: 'Journal',
};

const again: Record<string, string> = {
  opening: 'Book the opening balances again.',
  bank: 'Code the bank line again.',
  journal: 'Enter the journal again.',
  pay_run: 'Correct the pay run in the payroll system.',
};

export function explain({ kind, state, refusal }: Pick<Stopped, 'kind' | 'state' | 'refusal'>) {
  if (state === 'conflicted') {
    return {
      reason: 'The ledger already holds a different entry under the reference of this booking.',
      action: 'Ask your operator to compare the books with the ledger.',
    };
  }
  const locked = /^PERIOD_LOCKED through (\d{4}-\d{2}-\d{2})/.exec(refusal ?? '')?.[1];
  const reason = locked
    ? `The period is locked through ${locked}.`
    : refusal?.startsWith('ALREADY_REVERSED')
      ? 'The entry was already reversed in the ledger.'
      : `The ledger refused it (${refusal ?? 'no reason given'}).`;
  return { reason, action: again[kind] ?? 'Ask your operator: nothing is booked for it.' };
}

export async function countRefused(client: PoolClient, tenant: string): Promise<number> {
  const { rows } = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${stopped}`, [tenant]);
  return rows[0]!.count;
}

export async function listRefused(client: PoolClient, tenant: string): Promise<RefusedBookings> {
  const { rows } = await client.query<Stopped & { total: number }>(
    `SELECT count(*) OVER ()::int AS total, p.id, p.external_id AS key, p.kind, p.posting_date::text AS date, p.state, p.refusal,
       (SELECT v.description FROM bank_line_versions v WHERE v.tenant_id = $1 AND v.line_id = l.id
        ORDER BY v.number DESC LIMIT 1) AS line
     FROM ${stopped} ORDER BY p.posting_date, p.created_at, p.id LIMIT 100`,
    [tenant],
  );
  const totals = await client.query<{ posting: string; currency: string; amount: string }>(
    `SELECT posting_id AS posting, currency, sum(amount)::text AS amount FROM posting_lines
     WHERE tenant_id = $1 AND posting_id = ANY($2::uuid[]) AND side = 'debit' GROUP BY posting_id, currency
     ORDER BY currency`,
    [tenant, rows.map(({ id }) => id)],
  );
  const bookings = rows.map((posting) => {
    const { id, key, kind, date, state, line } = posting;
    const amounts = totals.rows
      .filter((total) => total.posting === id)
      .map(({ currency, amount }) => ({ total: { amount, currency }, decimals: decimalsOf(currency) }));
    const what = line ? `${names[kind]}: ${line}` : names[kind] ?? kind;
    return { key, date, what, amounts, state, ...explain(posting) };
  });
  return { total: rows[0]?.total ?? 0, bookings };
}
