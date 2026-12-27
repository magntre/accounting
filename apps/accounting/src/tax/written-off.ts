export const notTakenBack = (posting: string) => `NOT EXISTS (SELECT FROM postings u
    WHERE u.tenant_id = ${posting}.tenant_id AND u.reverses_posting_id = ${posting}.id AND u.state NOT IN ('refused', 'conflicted'))`;

export const counted = (posting: string) =>
  `${posting}.state <> 'refused' AND NOT (${posting}.state = 'conflicted' AND ${posting}.kind = 'reversal')`;

export const standingWriteOff = (due: string) => `SELECT w.id FROM tax_write_offs w
  JOIN postings q ON q.tenant_id = w.tenant_id AND q.id = w.posting_id AND q.state <> 'refused'
  WHERE w.tenant_id = ${due}.tenant_id AND w.due_id = coalesce(${due}.reduces_id, ${due}.id) AND NOT EXISTS (SELECT FROM postings u
    WHERE u.tenant_id = q.tenant_id AND u.reverses_posting_id = q.id AND u.state = 'booked')`;

export const writeOffStands = (due: string) => `EXISTS (${standingWriteOff(due)})`;
