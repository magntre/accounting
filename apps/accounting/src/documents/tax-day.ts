import type { PoolClient } from 'pg';
import { postingsByKey } from '../outbox/by-key.ts';
import { ownKey } from './unheld.ts';

const issues = (d: string) => `(SELECT g.id FROM ${postingsByKey('g', `${d}.tenant_id`, ownKey(d))}
  UNION ALL SELECT s.id FROM sent_invoices v JOIN postings s ON s.tenant_id = v.tenant_id AND s.external_id = v.sale_key
  WHERE v.tenant_id = ${d}.tenant_id AND v.source_id = ${d}.source_id)`;

const dueAtIssue = (d: string) => `EXISTS (SELECT FROM ${issues(d)} issue
  JOIN tax_dues gd ON gd.tenant_id = ${d}.tenant_id AND gd.posting_id = issue.id)`;

export const basisAtTheStart = (tenant: string) =>
  `(SELECT ts.basis FROM tax_settings ts WHERE ts.tenant_id = ${tenant} ORDER BY ts.starts_on LIMIT 1)`;

export const returnedBefore = (d: string) => `(coalesce(${basisAtTheStart(`${d}.tenant_id`)} = 'invoice', false)
  AND EXISTS (SELECT FROM postings o WHERE o.tenant_id = ${d}.tenant_id AND o.kind = 'opening' AND o.state <> 'refused'
    AND o.posting_date >= ${d}.document_date)
  AND NOT ${dueAtIssue(d)})`;

export const dueSinceIssue = (d: string) => `(${dueAtIssue(d)} OR ${returnedBefore(d)})`;

export async function invoiceBasisAtTheStart(client: PoolClient, tenant: string): Promise<boolean> {
  const { rows } = await client.query<{ invoice: boolean }>(
    `SELECT coalesce(${basisAtTheStart('$1')} = 'invoice', false) AS invoice`,
    [tenant],
  );
  return rows[0]?.invoice ?? false;
}

export const paidBeforeIssue = (rows: string, due: string) => `(SELECT min(paid.day) AS day FROM documents c
  CROSS JOIN LATERAL ${issues('c')} issue
  CROSS JOIN LATERAL (SELECT coalesce(y.true_date, y.posting_date) AS day FROM allocations a
    JOIN bank_matches bm ON bm.tenant_id = a.tenant_id AND bm.id = a.match_id AND bm.released_at IS NULL
    JOIN postings y ON y.tenant_id = bm.tenant_id AND y.id = bm.posting_id AND y.state = 'booked'
    WHERE a.tenant_id = c.tenant_id AND a.document_id = c.id AND a.amount > 0
    UNION ALL SELECT i.paid_on FROM invoice_payments i
    JOIN postings y ON y.tenant_id = i.tenant_id AND y.id = i.posting_id AND y.state = 'booked'
    WHERE i.tenant_id = c.tenant_id AND i.document_id = c.id AND NOT EXISTS (SELECT FROM postings r
      WHERE r.tenant_id = i.tenant_id AND r.reverses_posting_id = i.posting_id AND r.state = 'booked')) paid
  WHERE c.tenant_id = ${due}.tenant_id AND c.id = ${rows}.document_id AND issue.id = ${due}.posting_id)`;

export async function copyDues(client: PoolClient, tenant: string, from: string, to: string): Promise<void> {
  await client.query(
    `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
     SELECT tenant_id, gen_random_uuid(), tax_row_id, $3, due_date, net, tax, gross, home_net, home_tax, home_gross
     FROM tax_dues WHERE tenant_id = $1 AND posting_id = $2`,
    [tenant, from, to],
  );
}
