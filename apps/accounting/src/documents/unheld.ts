import type { PoolClient } from 'pg';
import { postingsByKey } from '../outbox/by-key.ts';
import { refused } from '../refusal.ts';

export const notHeld = (of: 'invoice' | 'bill') =>
  refused({ code: 'entry_refused', message: `the books do not hold this ${of}: see how its booking stands` });

export const notInBooks = (d: string) => `(${d}.kind = 'bill' AND EXISTS (SELECT FROM bill_drafts a
    WHERE a.tenant_id = ${d}.tenant_id AND a.id = ${d}.id AND a.approved_at IS NOT NULL)
  AND NOT EXISTS (SELECT FROM ${postingsByKey('k', `${d}.tenant_id`, `'acc:bill/' || ${d}.id || '/1'`)}
    WHERE k.state IN ('pending', 'booked'))
  OR coalesce((SELECT bool_and(k.state IN ('refused', 'conflicted')) FROM sent_invoices v
    JOIN postings k ON k.tenant_id = v.tenant_id AND k.external_id = v.sale_key
    WHERE v.tenant_id = ${d}.tenant_id AND v.source_id = ${d}.source_id), false))`;

export async function namesUnheldBill(client: PoolClient, tenant: string, ids: string[]) {
  const { rowCount } = await client.query(
    `SELECT FROM documents d
     WHERE d.tenant_id = $1 AND d.id = ANY($2::uuid[]) AND d.kind = 'bill' AND d.removed_at IS NULL AND ${notInBooks('d')} LIMIT 1`,
    [tenant, ids],
  );
  return Boolean(rowCount);
}
