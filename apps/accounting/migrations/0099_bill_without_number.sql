ALTER TABLE documents DROP CONSTRAINT documents_number_check;
ALTER TABLE documents ADD CONSTRAINT documents_number_check
  CHECK (char_length(number) <= 50 AND (number <> '' OR (kind = 'bill' AND source_id IS NULL))) NOT VALID;
DROP INDEX documents_live;
CREATE UNIQUE INDEX documents_live ON documents (tenant_id, kind, party, number) WHERE removed_at IS NULL AND number <> '';
