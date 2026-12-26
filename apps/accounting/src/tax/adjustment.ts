export const claimedTax = (due: string, column = 'home_tax') =>
  `(CASE ${due}.kind WHEN 'adjustment' THEN -${due}.${column} ELSE ${due}.${column} END)`;

export const dueCode = (due: string, row: string) => `CASE ${due}.kind WHEN 'adjustment' THEN 'input_adjustment' ELSE ${row}.code END`;

export const adjustmentStands = (due: string) => `EXISTS (SELECT FROM tax_dues j
  JOIN postings q ON q.tenant_id = j.tenant_id AND q.id = j.posting_id AND q.state <> 'refused'
  WHERE j.tenant_id = ${due}.tenant_id AND j.tax_row_id = ${due}.tax_row_id AND j.kind = 'adjustment')`;
