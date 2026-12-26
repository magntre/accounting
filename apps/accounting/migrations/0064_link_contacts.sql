ALTER TABLE documents NO FORCE ROW LEVEL SECURITY;
ALTER TABLE bill_drafts NO FORCE ROW LEVEL SECURITY;
ALTER TABLE contacts NO FORCE ROW LEVEL SECURITY;
ALTER TABLE deliveries NO FORCE ROW LEVEL SECURITY;

UPDATE documents d SET contact_id = c.id
FROM (
  SELECT DISTINCT ON (tenant_id, source_id) tenant_id, source_id, body::jsonb -> 'contact' ->> 'source_id' AS contact
  FROM deliveries WHERE outcome = 'ACCEPTED'
  ORDER BY tenant_id, source_id, received_at DESC, body_sha256
) sent
JOIN contacts c ON c.tenant_id = sent.tenant_id AND c.source_id = sent.contact
WHERE d.tenant_id = sent.tenant_id AND d.source_id = sent.source_id AND d.contact_id IS NULL;

INSERT INTO contacts (tenant_id, changed_at, name, email, country, address_lines, tax_number)
SELECT DISTINCT ON (d.tenant_id, lower(btrim(regexp_replace(d.party, '\s+', ' ', 'g'))))
  d.tenant_id, (extract(epoch FROM now()) * 1000000)::bigint * 1000, btrim(regexp_replace(d.party, '\s+', ' ', 'g')),
  '', '', '{}', ''
FROM documents d
WHERE d.contact_id IS NULL AND d.removed_at IS NULL AND btrim(regexp_replace(d.party, '\s+', ' ', 'g')) <> ''
  AND NOT EXISTS (SELECT FROM contacts c WHERE c.tenant_id = d.tenant_id
    AND lower(btrim(regexp_replace(c.name, '\s+', ' ', 'g'))) = lower(btrim(regexp_replace(d.party, '\s+', ' ', 'g'))))
ORDER BY d.tenant_id, lower(btrim(regexp_replace(d.party, '\s+', ' ', 'g'))), d.document_date DESC, d.id;

WITH named AS (
  SELECT DISTINCT ON (tenant_id, lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))))
    tenant_id, lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) AS key, id
  FROM contacts
  ORDER BY tenant_id, lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))), source_id NULLS FIRST, id
), documented AS (
  UPDATE documents d SET contact_id = n.id FROM named n
  WHERE d.contact_id IS NULL AND n.tenant_id = d.tenant_id
    AND n.key = lower(btrim(regexp_replace(d.party, '\s+', ' ', 'g')))
)
UPDATE bill_drafts b SET contact_id = n.id FROM named n
WHERE b.contact_id IS NULL AND b.discarded_at IS NULL AND b.approved_at IS NULL AND n.tenant_id = b.tenant_id
  AND n.key = lower(btrim(regexp_replace(b.supplier, '\s+', ' ', 'g')));

ALTER TABLE documents VALIDATE CONSTRAINT documents_tenant_id_contact_id_fkey;
ALTER TABLE bill_drafts VALIDATE CONSTRAINT bill_drafts_tenant_id_contact_id_fkey;

ALTER TABLE documents FORCE ROW LEVEL SECURITY;
ALTER TABLE bill_drafts FORCE ROW LEVEL SECURITY;
ALTER TABLE contacts FORCE ROW LEVEL SECURITY;
ALTER TABLE deliveries FORCE ROW LEVEL SECURITY;
