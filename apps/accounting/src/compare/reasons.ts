import type { PoolClient } from 'pg';
import { current, listed, uncoded } from '../bank/views.ts';
import type { Day } from '../countries/tax.ts';
import { bookedAfter } from '../reports/booked-later.ts';
import { unsettledTo } from '../reports/reports.ts';

export type What = 'uncoded' | 'unbooked' | 'later';
export type Seen = { what: What; code: string; amount: bigint; earlierYear: boolean };

const entries = (what: What, postings: string, dated: string, only = 'true') => `
  SELECT '${what}' AS what, a.code, ${dated} < $4 AS "earlierYear",
    CASE l.side WHEN 'debit' THEN -l.amount ELSE l.amount END AS amount
  FROM ${postings} p
  JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id AND l.currency = $3
  JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
  WHERE p.tenant_id = $1 AND ${only}`;

const stillStands = `NOT EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
    AND r.state IN ('pending', 'booked'))
  AND NOT EXISTS (SELECT FROM postings o WHERE o.tenant_id = p.tenant_id AND o.id = p.reverses_posting_id AND o.posting_date > $2)`;

const seenSql = `
  SELECT what, code, "earlierYear", sum(amount)::text AS amount
  FROM (
    SELECT 'uncoded' AS what, a.code, false AS "earlierYear", -v.amount AS amount
    FROM ${listed}
    JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
    WHERE v.tenant_id = $1 AND v.currency = $3 AND v.line_date <= $2 AND l.removed_at IS NULL AND ${current} AND ${uncoded}
    UNION ALL ${entries('unbooked', `(SELECT p.* ${unsettledTo} AND p.state = 'pending')`, 'coalesce(p.true_date, p.posting_date)')}
    UNION ALL ${entries('later', 'postings', 'p.true_date', `${bookedAfter} AND ${stillStands}`)}
  ) seen
  GROUP BY what, code, "earlierYear"
  ORDER BY what, code, "earlierYear"`;

export async function seenReasons(client: PoolClient, tenant: string, date: Day, currency: string, yearFrom: Day): Promise<Seen[]> {
  const { rows } = await client.query<Omit<Seen, 'amount'> & { amount: string }>(seenSql, [tenant, date, currency, yearFrom]);
  return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
}
