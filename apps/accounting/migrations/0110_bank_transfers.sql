CREATE TABLE bank_transfers (
  tenant_id uuid NOT NULL,
  posting_id uuid NOT NULL,
  other_bank_account_id uuid NOT NULL,
  answers_posting_id uuid CHECK (answers_posting_id <> posting_id),
  PRIMARY KEY (tenant_id, posting_id),
  FOREIGN KEY (tenant_id, posting_id) REFERENCES postings,
  FOREIGN KEY (tenant_id, other_bank_account_id) REFERENCES bank_accounts,
  FOREIGN KEY (tenant_id, answers_posting_id) REFERENCES postings
);

CREATE INDEX bank_transfers_answers ON bank_transfers (tenant_id, answers_posting_id);

CREATE TRIGGER keep BEFORE UPDATE ON bank_transfers FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON bank_transfers FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON bank_transfers EXECUTE FUNCTION refuse_change();

ALTER TABLE bank_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_transfers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bank_transfers
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON bank_transfers TO accounting_server;

ALTER TABLE accounts DROP CONSTRAINT accounts_role_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_check
  CHECK (role IN ('opening_balances', 'tax', 'tax_pending', 'tax_rounding', 'receivable', 'payable', 'gateway_clearing', 'sales', 'fx_clearing', 'fx_result', 'transfers')) NOT VALID;
