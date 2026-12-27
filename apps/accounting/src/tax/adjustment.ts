import { creditUndone } from '../documents/credited.ts';

export const claimedTax = (due: string, column = 'home_tax') =>
  `(CASE ${due}.kind WHEN 'adjustment' THEN -${due}.${column} ELSE ${due}.${column} END)`;

export const dueCode = (due: string, row: string) => `CASE ${due}.kind WHEN 'adjustment' THEN 'input_adjustment' ELSE ${row}.code END`;

export const adjustmentStands = (due: string) => `EXISTS (SELECT FROM tax_rows b
  JOIN credit_notes n ON n.tenant_id = b.tenant_id AND n.document_id = b.document_id
  JOIN postings q ON q.tenant_id = n.tenant_id AND q.id = n.posting_id AND q.state <> 'refused' AND NOT ${creditUndone('q')}
  JOIN tax_dues j ON j.tenant_id = q.tenant_id AND j.posting_id = q.id
  WHERE b.tenant_id = ${due}.tenant_id AND b.id = ${due}.tax_row_id
    AND (j.kind = 'adjustment' AND j.tax_row_id = b.id
      OR j.kind = 'ordinary' AND EXISTS (SELECT FROM postings mine
        JOIN credit_lines l ON l.tenant_id = n.tenant_id AND l.credit_id = n.id
        JOIN tax_rows a ON a.tenant_id = l.tenant_id AND a.document_id = l.document_id AND a.position = l.position
        JOIN tax_dues m ON m.tenant_id = a.tenant_id AND m.tax_row_id = a.id AND m.posting_id = mine.id
        WHERE mine.tenant_id = n.tenant_id AND mine.id = ${due}.posting_id AND coalesce(mine.made_at, mine.created_at) < coalesce(q.made_at, q.created_at))))`;

export const fromCredit = (due: string) => `EXISTS (SELECT FROM postings k
  WHERE k.tenant_id = ${due}.tenant_id AND k.id = ${due}.posting_id AND k.kind = 'credit')`;

export const clamped = (value: bigint, to: bigint) => {
  const [low, high] = to < 0n ? [to, 0n] : [0n, to];
  return value < low ? low : value > high ? high : value;
};
