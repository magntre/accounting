import { payRunPrefix } from '../pay-runs/chain.ts';
import { addedPrefix } from './opening-balances.ts';
import { latestSupply, supplyInfoNow } from '../tax/supply.ts';
import { notTakenBack } from '../tax/written-off.ts';

export const addedOpening = (row: string) => `(${row}.kind = 'opening' AND starts_with(${row}.external_id, '${addedPrefix}'))`;

const bookedAgainUnder = `CASE
  WHEN ${addedOpening('p')} THEN '{}'
  WHEN p.kind IN ('bank', 'opening', 'tax_writeoff') AND p.external_id ~ '/[0-9]+$'
  THEN ARRAY[p.external_id, regexp_replace(p.external_id, '[0-9]+$', '') || (substring(p.external_id from '[0-9]+$')::numeric + 1)]
  ELSE ARRAY[p.external_id] END`;

export const postingsWhere = (condition: string) => `(SELECT p.*, ${bookedAgainUnder} AS again_under FROM postings p
    WHERE p.tenant_id = $1 AND ${condition} OFFSET 0) p`;

const voidedDocument = `p.state = 'refused' AND p.kind IN ('bill', 'invoice') AND EXISTS (SELECT FROM document_voids o
    WHERE o.tenant_id = $1 AND o.document_id = CASE WHEN p.kind IN ('bill', 'invoice') THEN split_part(p.external_id, '/', 2)::uuid END)`;

const spentWriteOff = `p.state = 'refused' AND EXISTS (SELECT FROM tax_write_offs w
    JOIN tax_dues d ON d.tenant_id = w.tenant_id AND d.id = w.due_id
    JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
    JOIN postings o ON o.tenant_id = d.tenant_id AND o.id = d.posting_id
    ${latestSupply('t')}
    WHERE w.tenant_id = $1 AND w.posting_id = p.id
      AND (${supplyInfoNow} = 'held' OR NOT ${notTakenBack('o')}))`;

const replacedPayRun = `p.state = 'refused' AND p.kind = 'pay_run' AND EXISTS (SELECT FROM pay_runs r
    WHERE r.tenant_id = $1 AND r.replaces = substr(p.external_id, ${payRunPrefix.length + 1}))`;

export const waitsForSomebody = `coalesce(p.refusal, '') NOT IN ('ABANDONED', 'REPLACED')
    AND NOT (${voidedDocument})
    AND NOT (${replacedPayRun})
    AND NOT (${spentWriteOff})
    AND (p.state = 'conflicted' OR NOT EXISTS (SELECT FROM bank_matches m
      JOIN bank_lines l ON l.tenant_id = m.tenant_id AND l.id = m.line_id
      WHERE m.tenant_id = $1 AND m.posting_id = p.id AND m.leg = 1
        AND (l.excluded_reason IS NOT NULL OR l.gone_at IS NOT NULL OR l.removed_at IS NOT NULL)))
    AND NOT EXISTS (SELECT FROM sent_invoices v JOIN documents x ON x.tenant_id = v.tenant_id AND x.source_id = v.source_id
      WHERE v.tenant_id = $1 AND v.sale_key = p.external_id AND x.removed_at IS NOT NULL)
    AND NOT EXISTS (SELECT FROM postings q WHERE q.tenant_id = $1
      AND q.external_id = ANY(p.again_under) AND (q.created_at, q.id) > (p.created_at, p.id))
    AND NOT EXISTS (SELECT FROM bank_matches m
      JOIN bank_matches later ON later.tenant_id = m.tenant_id AND later.line_id = m.line_id
        AND later.created_at > m.created_at
      WHERE m.tenant_id = $1 AND m.posting_id = p.id)
    AND NOT EXISTS (SELECT FROM refused_dealt r WHERE r.tenant_id = $1 AND r.posting_id = p.id)`;
