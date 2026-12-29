CREATE TABLE money_held_use (
  tenant_id uuid NOT NULL,
  match_id uuid NOT NULL,
  held_match_id uuid NOT NULL,
  held_position smallint NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  home_amount bigint NOT NULL CHECK (home_amount >= 0),
  PRIMARY KEY (tenant_id, match_id),
  FOREIGN KEY (tenant_id, match_id) REFERENCES bank_matches,
  FOREIGN KEY (tenant_id, held_match_id, held_position) REFERENCES money_held
);

CREATE INDEX money_held_use_of ON money_held_use (tenant_id, held_match_id, held_position);

CREATE TRIGGER keep BEFORE UPDATE ON money_held_use FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON money_held_use FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON money_held_use EXECUTE FUNCTION refuse_change();

ALTER TABLE money_held_use ENABLE ROW LEVEL SECURITY;
ALTER TABLE money_held_use FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON money_held_use
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON money_held_use TO accounting_server;

ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check
  CHECK (kind IN ('opening', 'reversal', 'bank', 'invoice', 'payment', 'return', 'pay_run', 'journal', 'bill', 'credit', 'paid_other', 'tax_writeoff', 'refund', 'set_off', 'held_use')) NOT VALID;
