export const stillUsed = (use: string) => `EXISTS (SELECT FROM bank_matches um
  WHERE um.tenant_id = ${use}.tenant_id AND um.id = ${use}.match_id AND um.released_at IS NULL)`;

export const stillHeld = (held: string) => `EXISTS (SELECT FROM bank_matches sm
  JOIN postings sp ON sp.tenant_id = sm.tenant_id AND sp.id = sm.posting_id AND sp.state <> 'refused'
  WHERE sm.tenant_id = ${held}.tenant_id AND sm.id = ${held}.match_id AND sm.released_at IS NULL
    AND NOT EXISTS (SELECT FROM postings sr WHERE sr.tenant_id = sp.tenant_id AND sr.reverses_posting_id = sp.id AND sr.state <> 'refused'))`;
