const nextAttempt = `CASE WHEN p.kind IN ('bank', 'opening', 'paid_other', 'refund', 'set_off') AND p.external_id ~ '/[0-9]+$'
  THEN regexp_replace(p.external_id, '[0-9]+$', '') || (substring(p.external_id from '[0-9]+$')::numeric + 1)
  ELSE p.external_id END`;

export const postingsWhere = (condition: string) => `(SELECT p.*, ${nextAttempt} AS next_id FROM postings p
    WHERE p.tenant_id = $1 AND ${condition} OFFSET 0) p`;

const voidedDocument = `p.state = 'refused' AND p.kind IN ('bill', 'invoice') AND EXISTS (SELECT FROM document_voids o
    WHERE o.tenant_id = $1 AND o.document_id = CASE WHEN p.kind IN ('bill', 'invoice') THEN split_part(p.external_id, '/', 2)::uuid END)`;

export const waitsForSomebody = `coalesce(p.refusal, '') NOT IN ('ABANDONED', 'REPLACED')
    AND NOT (${voidedDocument})
    AND (p.state = 'conflicted' OR NOT EXISTS (SELECT FROM bank_matches m
      JOIN bank_lines l ON l.tenant_id = m.tenant_id AND l.id = m.line_id
      WHERE m.tenant_id = $1 AND m.posting_id = p.id AND m.leg = 1
        AND (l.excluded_reason IS NOT NULL OR l.gone_at IS NOT NULL OR l.removed_at IS NOT NULL)))
    AND NOT EXISTS (SELECT FROM sent_invoices v JOIN documents x ON x.tenant_id = v.tenant_id AND x.source_id = v.source_id
      WHERE v.tenant_id = $1 AND v.sale_key = p.external_id AND x.removed_at IS NOT NULL)
    AND NOT EXISTS (SELECT FROM postings q WHERE q.tenant_id = $1
      AND q.external_id = ANY(ARRAY[p.external_id, p.next_id]) AND (q.created_at, q.id) > (p.created_at, p.id))
    AND NOT EXISTS (SELECT FROM bank_matches m
      JOIN bank_matches later ON later.tenant_id = m.tenant_id AND later.line_id = m.line_id
        AND later.created_at > m.created_at
      WHERE m.tenant_id = $1 AND m.posting_id = p.id)
    AND NOT EXISTS (SELECT FROM refused_dealt r WHERE r.tenant_id = $1 AND r.posting_id = p.id)`;
