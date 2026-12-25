ALTER TABLE journals ADD COLUMN asked jsonb;

ALTER TABLE tax_rows ADD COLUMN journal_posting_id uuid;
ALTER TABLE tax_rows DROP CONSTRAINT tax_rows_source;
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_source
  CHECK (num_nonnulls(match_id, document_id, journal_posting_id) = 1) NOT VALID;
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_of_journal UNIQUE (tenant_id, journal_posting_id, position);
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_journal
  FOREIGN KEY (tenant_id, journal_posting_id) REFERENCES journals NOT VALID;
