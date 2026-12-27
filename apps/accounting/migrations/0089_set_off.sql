ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check
  CHECK (kind IN ('opening', 'reversal', 'bank', 'invoice', 'payment', 'return', 'pay_run', 'journal', 'bill', 'credit', 'paid_other', 'tax_writeoff', 'refund', 'set_off')) NOT VALID;
