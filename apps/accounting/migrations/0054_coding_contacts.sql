ALTER TABLE contacts ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE contacts DROP CONSTRAINT contacts_pkey;
ALTER TABLE contacts ADD PRIMARY KEY (tenant_id, id);
ALTER TABLE contacts ADD UNIQUE (tenant_id, source_id);
ALTER TABLE contacts ALTER COLUMN source_id DROP NOT NULL;

ALTER TABLE bank_matches ADD COLUMN contact_id uuid;
ALTER TABLE bank_matches ADD COLUMN note text CHECK (char_length(note) BETWEEN 1 AND 500 AND note !~ '[[:cntrl:]]');
ALTER TABLE bank_matches ADD COLUMN contact_name text;
ALTER TABLE bank_matches ADD CHECK ((contact_id IS NULL) = (contact_name IS NULL)) NOT VALID;
ALTER TABLE bank_matches ADD FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts NOT VALID;
CREATE INDEX bank_line_versions_by_description ON bank_line_versions (tenant_id, description);
