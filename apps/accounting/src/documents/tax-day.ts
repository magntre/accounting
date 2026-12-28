import { postingsByKey } from '../outbox/by-key.ts';
import { ownKey } from './unheld.ts';

export const dueSinceIssue = (d: string) => `EXISTS (SELECT FROM ${postingsByKey('g', `${d}.tenant_id`, ownKey(d))}
  JOIN tax_dues gd ON gd.tenant_id = g.tenant_id AND gd.posting_id = g.id)`;

export const paidBeforeIssue = (rows: string, due: string) => `(SELECT min(coalesce(y.true_date, y.posting_date)) AS day FROM documents c
  CROSS JOIN LATERAL (SELECT g.id FROM ${postingsByKey('g', 'c.tenant_id', ownKey('c'))}) issue
  JOIN allocations a ON a.tenant_id = c.tenant_id AND a.document_id = c.id AND a.amount > 0
  JOIN bank_matches bm ON bm.tenant_id = a.tenant_id AND bm.id = a.match_id AND bm.released_at IS NULL
  JOIN postings y ON y.tenant_id = bm.tenant_id AND y.id = bm.posting_id AND y.state = 'booked'
  WHERE c.tenant_id = ${due}.tenant_id AND c.id = ${rows}.document_id AND issue.id = ${due}.posting_id)`;
