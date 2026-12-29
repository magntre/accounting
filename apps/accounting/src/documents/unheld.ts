import type { PoolClient } from 'pg';
import { postingsByKey } from '../outbox/by-key.ts';
import { refused } from '../refusal.ts';

export const notHeld = (of: 'invoice' | 'bill') =>
  refused({ code: 'entry_refused', message: `the books do not hold this ${of}: see how its booking stands` });

const approvedFrom = (drafts: 'bill_drafts' | 'invoice_drafts', d: string) => `EXISTS (SELECT FROM ${drafts} a
    WHERE a.tenant_id = ${d}.tenant_id AND a.id = ${d}.id AND a.approved_at IS NOT NULL)`;

export const suppliedOn = (d: string) => `coalesce((SELECT i.money_from FROM invoice_drafts i
    WHERE i.tenant_id = ${d}.tenant_id AND i.id = ${d}.id AND ${d}.kind = 'invoice'), ${d}.document_date)`;

export const typedInvoice = (d: string) => approvedFrom('invoice_drafts', d);

export const ownKey = (d: string) => `'acc:' || CASE ${d}.kind WHEN 'bill' THEN 'bill/' ELSE 'inv/' END || ${d}.id || '/1'`;

export const notInBooks = (d: string) => `((${d}.kind = 'bill' AND ${approvedFrom('bill_drafts', d)} OR ${d}.kind = 'invoice' AND ${typedInvoice(d)})
  AND NOT EXISTS (SELECT FROM ${postingsByKey('k', `${d}.tenant_id`, ownKey(d))}
    WHERE k.state IN ('pending', 'booked'))
  OR coalesce((SELECT bool_and(k.state IN ('refused', 'conflicted')) FROM sent_invoices v
    JOIN postings k ON k.tenant_id = v.tenant_id AND k.external_id = v.sale_key
    WHERE v.tenant_id = ${d}.tenant_id AND v.source_id = ${d}.source_id), false))`;

export const hasVoid = (d: string) => `EXISTS (SELECT FROM document_voids o
    WHERE o.tenant_id = ${d}.tenant_id AND o.document_id = ${d}.id)`;

export const voidRefused = (d: string) => `(${d}.removed_at IS NOT NULL
  AND ${hasVoid(d)}
  AND (SELECT bool_and(k.state IN ('refused', 'conflicted') AND coalesce(k.refusal, '') NOT LIKE 'ALREADY_REVERSED%')
    FROM ${postingsByKey('k', `${d}.tenant_id`, `${ownKey(d)} || '/void'`)}) IS TRUE)`;

export const inForce = (where: string, live = 'removed_at IS NULL', tail = '') => `(SELECT * FROM documents WHERE tenant_id = $1 AND ${live} AND ${where} ${tail})
  UNION ALL (SELECT * FROM documents WHERE tenant_id = $1 AND source_id IS NULL
    AND id IN (SELECT document_id FROM document_voids WHERE tenant_id = $1) AND ${voidRefused('documents')} AND ${where} ${tail})`;

export async function unheldAmong(client: PoolClient, tenant: string, ids: string[]): Promise<'invoice' | 'bill' | undefined> {
  const { rows } = await client.query<{ kind: 'invoice' | 'bill' }>(
    `SELECT d.kind FROM documents d
     WHERE d.tenant_id = $1 AND d.id = ANY($2::uuid[]) AND d.removed_at IS NULL AND ${notInBooks('d')} LIMIT 1`,
    [tenant, ids],
  );
  return rows.at(0)?.kind;
}
