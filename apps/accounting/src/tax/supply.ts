export const latestSupply = (of: string, document = `${of}.document_id`) => `LEFT JOIN LATERAL (
    SELECT v.document_id, v.held_on, bool_or(v.held_on IS NULL) OVER () AS withdrawn
    FROM supply_information v WHERE v.tenant_id = ${of}.tenant_id AND v.document_id = ${document}
    ORDER BY v.version DESC LIMIT 1) s ON true`;

export const latestCodingSupply = (of: string, match = `${of}.match_id`) => `LEFT JOIN LATERAL (
    SELECT v.held_on FROM coding_supply_information v WHERE v.tenant_id = ${of}.tenant_id AND v.match_id = ${match}
    ORDER BY v.version DESC LIMIT 1) k ON true`;

export const codingClaimed = (m: string) => `EXISTS (SELECT FROM tax_rows cr
  JOIN tax_dues cd ON cd.tenant_id = cr.tenant_id AND cd.tax_row_id = cr.id
  JOIN return_items ci ON ci.tenant_id = cd.tenant_id AND ci.due_id = cd.id AND ci.released_at IS NULL
  WHERE cr.tenant_id = ${m}.tenant_id AND cr.match_id = ${m}.id AND cr.supply_info <> 'held')`;

export const supplyInfoNow = `CASE WHEN s.document_id IS NULL OR t.supply_info IS NULL THEN t.supply_info
    WHEN s.held_on IS NULL THEN 'not_held' ELSE 'held' END`;

export const supplyClaimed = (document: string) => `EXISTS (SELECT FROM tax_rows cr
  JOIN tax_dues cd ON cd.tenant_id = cr.tenant_id AND cd.tax_row_id = cr.id
  JOIN return_items ci ON ci.tenant_id = cd.tenant_id AND ci.due_id = cd.id AND ci.released_at IS NULL
  WHERE cr.tenant_id = ${document}.tenant_id AND cr.document_id = ${document}.id)`;

export const taxGivenBack = (document: string) => `EXISTS (SELECT FROM tax_rows gr
  JOIN tax_dues gd ON gd.tenant_id = gr.tenant_id AND gd.tax_row_id = gr.id AND gd.kind = 'adjustment'
  JOIN postings gp ON gp.tenant_id = gd.tenant_id AND gp.id = gd.posting_id AND gp.state NOT IN ('refused', 'conflicted')
  WHERE gr.tenant_id = ${document}.tenant_id AND gr.document_id = ${document}.id)`;

export const supplyHeld = (document: string) => `EXISTS (SELECT FROM tax_rows t
  ${latestSupply('t')}
  WHERE t.tenant_id = ${document}.tenant_id AND t.document_id = ${document}.id AND ${supplyInfoNow} = 'held')`;

export const supplyWanted = (document: string) => `EXISTS (SELECT FROM tax_rows t
  ${latestSupply('t')}
  WHERE t.tenant_id = ${document}.tenant_id AND t.document_id = ${document}.id AND ${supplyInfoNow} <> 'held')`;
