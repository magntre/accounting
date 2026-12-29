import type { PoolClient } from 'pg';
import type { DocumentEvent } from '../../../../libs/api/src/routes.ts';
import { typedInvoice } from './unheld.ts';

const log = `log AS MATERIALIZED (SELECT e.seq, e.at, e.action, e.subject,
    coalesce((SELECT u.name FROM users u WHERE u.tenant_id = e.tenant_id AND u.id = e.user_id), e.operator) AS by
  FROM events e WHERE e.tenant_id = $1 AND e.subject IN (SELECT $2::uuid
    UNION SELECT file_id FROM file_links WHERE tenant_id = $1 AND (document_id = $2 OR draft_id = $2)
    UNION SELECT coalesce(m.line_id, m.id) FROM allocations a JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
      WHERE a.tenant_id = $1 AND a.document_id = $2
    UNION SELECT id FROM credit_notes WHERE tenant_id = $1 AND document_id = $2
    UNION SELECT id FROM tax_write_offs WHERE tenant_id = $1 AND document_id = $2))`;

const found = (actions: string | string[], subject: string, rest: string) => `LEFT JOIN LATERAL (SELECT e.by FROM log e
  WHERE e.action IN (${[actions].flat().map((action) => `'${action}'`)}) AND e.subject = ${subject} ${rest} LIMIT 1) e ON true`;

const stands = `state NOT IN ('refused', 'conflicted')`;

const nth = (action: string, before: string) => found(action, 'coalesce(m.line_id, m.id)', `ORDER BY e.seq OFFSET (${before})`);

const linked = `file_links k WHERE k.tenant_id = $1 AND (k.document_id = $2 OR k.draft_id = $2)`;

const rows = `WITH ${log} SELECT x.at, x.what, x.by, x.name, x.amount::text AS amount FROM (
    SELECT e.at, CASE e.action WHEN 'bill_drafted' THEN 'entered' WHEN 'invoice_drafted' THEN 'entered'
        WHEN 'bill_approved' THEN 'approved' WHEN 'invoice_approved' THEN 'approved' WHEN 'bill_numbered' THEN 'numbered'
        WHEN 'supply_info_recorded' THEN 'supply_information'
        WHEN 'supply_info_withdrawn' THEN 'supply_information_withdrawn' ELSE 'voided' END AS what,
      e.by, NULL AS name, NULL::bigint AS amount, 0 AS rank
    FROM log e WHERE e.subject = $2 AND e.action IN ('bill_drafted', 'bill_approved', 'invoice_drafted', 'invoice_approved', 'supply_info_recorded', 'supply_info_withdrawn', 'document_voided', 'bill_numbered')
    UNION ALL
    SELECT d.created_at, 'entered', NULL, NULL, NULL, 0 FROM documents d
    WHERE d.tenant_id = $1 AND d.id = $2 AND d.source_id IS NULL
      AND NOT EXISTS (SELECT FROM bill_drafts b WHERE b.tenant_id = d.tenant_id AND b.id = d.id)
      AND NOT ${typedInvoice('d')}
    UNION ALL
    SELECT min(v.received_at), 'received', NULL, NULL, NULL, 0 FROM documents d
    JOIN deliveries v ON v.tenant_id = d.tenant_id AND v.source_id = d.source_id AND v.outcome = 'ACCEPTED'
    WHERE d.tenant_id = $1 AND d.id = $2 HAVING count(*) > 0
    UNION ALL
    SELECT p.updated_at, 'booked', NULL, NULL, NULL, 2 FROM postings p
    WHERE p.tenant_id = $1 AND p.external_id = $3 AND p.kind = $4 AND p.state = 'booked'
    UNION ALL
    SELECT l.linked_at, 'file_added', e.by, f.name, NULL, 1
    FROM (SELECT DISTINCT k.file_id, k.linked_at FROM ${linked}) l
    JOIN files f ON f.tenant_id = $1 AND f.id = l.file_id
    ${found('file_attached', 'l.file_id', 'AND e.at = l.linked_at')}
    UNION ALL
    SELECT l.removed_at, 'file_removed', e.by, f.name, NULL, 1
    FROM (SELECT k.* FROM ${linked} AND k.removed_at IS NOT NULL) l
    JOIN files f ON f.tenant_id = $1 AND f.id = l.file_id
    ${found('file_detached', 'l.file_id', 'AND e.at = l.removed_at')}
    WHERE l.draft_id IS NULL OR NOT EXISTS (SELECT FROM file_links m WHERE m.tenant_id = $1 AND m.document_id = $2
      AND m.file_id = l.file_id AND m.linked_at = l.linked_at)
    UNION ALL
    SELECT m.created_at, 'paid', e.by, NULL, a.amount, 3 FROM allocations a
    JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
    JOIN postings q ON q.tenant_id = m.tenant_id AND q.id = m.posting_id AND q.${stands}
    ${nth('coded', `SELECT count(*) FROM bank_matches o
      WHERE o.tenant_id = $1 AND o.line_id = m.line_id AND o.created_at < m.created_at`)}
    WHERE a.tenant_id = $1 AND a.document_id = $2
    UNION ALL
    SELECT r.created_at, 'payment_undone', e.by, NULL, a.amount, 4 FROM allocations a
    JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
    JOIN postings r ON r.tenant_id = m.tenant_id AND r.reverses_posting_id = m.posting_id AND r.${stands}
    ${nth('undone', `SELECT count(*) FROM bank_matches o
      JOIN postings s ON s.tenant_id = o.tenant_id AND s.reverses_posting_id = o.posting_id
      WHERE o.tenant_id = $1 AND o.line_id = m.line_id AND s.created_at < r.created_at`)}
    WHERE a.tenant_id = $1 AND a.document_id = $2
    UNION ALL
    SELECT p.created_at, 'paid', NULL, NULL, i.amount, 3 FROM invoice_payments i
    JOIN postings p ON p.tenant_id = i.tenant_id AND p.id = i.posting_id
    WHERE i.tenant_id = $1 AND i.document_id = $2 AND p.${stands}
    UNION ALL
    SELECT c.created_at, CASE c.kind WHEN 'bad_debt' THEN 'debt_written_off' WHEN 'recovery' THEN 'debt_recovered' ELSE 'credited' END, e.by, c.number,
      (SELECT abs(sum(l.gross)) FROM credit_lines l WHERE l.tenant_id = $1 AND l.credit_id = c.id), 1
    FROM credit_notes c
    JOIN postings p ON p.tenant_id = c.tenant_id AND p.id = c.posting_id AND p.${stands}
    ${found(['credit_noted', 'debt_written_off', 'debt_recovered'], 'c.id', 'ORDER BY e.seq')}
    WHERE c.tenant_id = $1 AND c.document_id = $2
    UNION ALL
    SELECT r.created_at, CASE c.kind WHEN 'bad_debt' THEN 'debt_write_off_undone' WHEN 'recovery' THEN 'debt_recovery_undone' ELSE 'credit_undone' END, e.by, c.number,
      (SELECT abs(sum(l.gross)) FROM credit_lines l WHERE l.tenant_id = $1 AND l.credit_id = c.id), 4
    FROM credit_notes c
    JOIN postings r ON r.tenant_id = c.tenant_id AND r.reverses_posting_id = c.posting_id AND r.${stands}
    ${found('undone', 'c.id', 'ORDER BY e.seq DESC')}
    WHERE c.tenant_id = $1 AND c.document_id = $2
    UNION ALL
    SELECT COALESCE(r.created_at, w.created_at), CASE WHEN r.id IS NULL THEN 'tax_written_off' ELSE 'tax_write_off_undone' END,
      e.by, CASE WHEN r.id IS NULL THEN w.reason END,
      (SELECT x.amount FROM posting_lines x WHERE x.tenant_id = p.tenant_id AND x.posting_id = p.id AND x.side = 'debit' LIMIT 1), CASE WHEN r.id IS NULL THEN 4 ELSE 5 END
    FROM tax_write_offs w
    JOIN tax_dues d ON d.tenant_id = w.tenant_id AND d.id = w.due_id
    JOIN postings p ON p.tenant_id = w.tenant_id AND p.id = w.posting_id AND p.${stands}
    CROSS JOIN LATERAL (VALUES (false), (true)) v(reversed)
    LEFT JOIN postings r ON v.reversed AND r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.${stands}
    LEFT JOIN LATERAL (SELECT e.by FROM log e WHERE e.subject = w.id
      AND e.action = CASE WHEN v.reversed THEN 'undone' ELSE 'tax_written_off' END LIMIT 1) e ON true
    WHERE w.tenant_id = $1 AND w.document_id = $2 AND (NOT v.reversed OR r.id IS NOT NULL)
  ) x ORDER BY x.at, x.rank, x.name, x.amount`;

type Row = Pick<DocumentEvent, 'what' | 'by' | 'name'> & { at: Date; amount: string | null };

export async function historyOf(
  client: PoolClient,
  { tenant, id, key, kind, currency, fileNames }: { tenant: string; id: string; key: string | null; kind: string; currency: string; fileNames: boolean },
): Promise<DocumentEvent[]> {
  const answered = await client.query<Row>(rows, [tenant, id, key, kind]);
  return answered.rows.map(({ at, what, by, name, amount }) => ({
    at: at.toISOString(),
    what,
    by,
    name: what.startsWith('file_') && !fileNames ? null : name,
    amount: amount === null ? null : { amount, currency },
  }));
}
