CREATE TABLE money_movements (
  tenant_id uuid NOT NULL,
  posting_id uuid NOT NULL,
  account_id uuid NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  moved_on date NOT NULL,
  foreign_amount bigint NOT NULL,
  home_amount bigint NOT NULL,
  PRIMARY KEY (tenant_id, posting_id, account_id, currency),
  CHECK (foreign_amount <> 0 OR home_amount <> 0),
  FOREIGN KEY (tenant_id, posting_id) REFERENCES postings,
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts
);

CREATE INDEX money_movements_account ON money_movements (tenant_id, account_id, currency, moved_on)
  INCLUDE (foreign_amount, home_amount);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON money_movements FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON money_movements EXECUTE FUNCTION refuse_change();

ALTER TABLE money_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE money_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON money_movements
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON money_movements TO accounting_server;

ALTER TABLE accounts DROP CONSTRAINT accounts_role_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_check
  CHECK (role IN ('opening_balances', 'tax', 'tax_pending', 'tax_rounding', 'receivable', 'payable', 'gateway_clearing', 'sales', 'fx_clearing', 'fx_result')) NOT VALID;
