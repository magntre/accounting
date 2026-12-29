export const creditUndone = (posting: string) => `EXISTS (SELECT FROM postings r
  WHERE r.tenant_id = ${posting}.tenant_id AND r.reverses_posting_id = ${posting}.id AND r.state = 'booked')`;

const creditsNot = (states: string, undone = true) => `SELECT n.tenant_id, n.id, n.document_id, n.number, n.credit_date, n.reason, n.posting_id, q.posting_date,
    x.position, x.net, x.tax, x.gross, x.home_net, x.home_tax, x.home_gross
  FROM credit_notes n
  JOIN credit_lines x ON x.tenant_id = n.tenant_id AND x.credit_id = n.id
  JOIN postings q ON q.tenant_id = n.tenant_id AND q.id = n.posting_id AND q.state NOT IN (${states})${undone ? ` AND NOT ${creditUndone('q')}` : ''}`;

export const creditsOf = creditsNot(`'refused', 'conflicted'`);
export const creditsHeld = creditsNot(`'refused'`);
export const creditsOnceBooked = creditsNot(`'refused', 'conflicted'`, false);

export const creditedOn = (document: string) => `(SELECT coalesce(sum(c.gross), 0) FROM (${creditsOf}) c
  WHERE c.tenant_id = ${document}.tenant_id AND c.document_id = ${document}.id)`;

export const creditedLine = (column: 'net' | 'tax' | 'gross' | 'home_net' | 'home_tax' | 'home_gross', line: string) => `(SELECT coalesce(sum(c.${column}), 0) FROM (${creditsOf}) c
  WHERE c.tenant_id = ${line}.tenant_id AND c.document_id = ${line}.document_id AND c.position = ${line}.position)`;

export type CreditKind = 'credit' | 'bad_debt' | 'recovery';

export const closingOn = (posting: string) => `(SELECT json_build_object('tax', sum(g.tax)::text, 'box', bool_or(g.gross <> 0),
    'currency', (SELECT home_currency FROM books k WHERE k.tenant_id = ${posting}.tenant_id))
  FROM (SELECT sum(d.home_tax) AS tax, sum(d.home_gross) AS gross FROM tax_dues d
    JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
    WHERE d.tenant_id = ${posting}.tenant_id AND d.posting_id = ${posting}.id AND d.closing GROUP BY t.code) g
  HAVING count(*) > 0)`;
