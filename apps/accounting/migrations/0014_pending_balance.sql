CREATE TABLE bank_pending (
  tenant_id uuid NOT NULL,
  bank_account_id uuid NOT NULL,
  number integer NOT NULL,
  line_date date NOT NULL,
  amount bigint NOT NULL CHECK (amount <> 0),
  description text NOT NULL CHECK (char_length(description) <= 500),
  PRIMARY KEY (tenant_id, bank_account_id, number),
  FOREIGN KEY (tenant_id, bank_account_id) REFERENCES bank_accounts
);

ALTER TABLE bank_pending ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_pending FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bank_pending
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT, DELETE ON bank_pending TO accounting_server;

ALTER TABLE bank_feeds ADD COLUMN balance bigint, ADD COLUMN balance_at timestamptz;
ALTER TABLE bank_feeds ADD CHECK ((balance IS NULL) = (balance_at IS NULL)) NOT VALID;
ALTER TABLE bank_feeds ADD CHECK (subject IS NOT NULL OR balance_at IS NULL) NOT VALID;
GRANT UPDATE (balance, balance_at) ON bank_feeds TO accounting_server;
