ALTER TABLE bank_matches ALTER COLUMN line_id DROP NOT NULL;
ALTER TABLE bank_matches ALTER COLUMN line_version DROP NOT NULL;
ALTER TABLE bank_matches ADD CONSTRAINT bank_matches_line CHECK ((line_id IS NULL) = (line_version IS NULL)) NOT VALID;
ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check
  CHECK (kind IN ('opening', 'reversal', 'bank', 'invoice', 'payment', 'return', 'pay_run', 'journal', 'bill', 'credit', 'paid_other')) NOT VALID;
