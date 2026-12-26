ALTER TABLE bill_drafts ADD COLUMN duplicate_note text;
ALTER TABLE bill_drafts ADD CONSTRAINT bill_drafts_duplicate_note
  CHECK (char_length(duplicate_note) BETWEEN 1 AND 500 AND duplicate_note !~ '[[:cntrl:]]') NOT VALID;
GRANT UPDATE (duplicate_note) ON bill_drafts TO accounting_server;
