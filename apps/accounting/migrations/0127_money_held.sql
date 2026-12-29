CREATE TABLE money_held (
  tenant_id uuid NOT NULL,
  match_id uuid NOT NULL,
  position smallint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('deposit', 'money')),
  currency text NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  home_amount bigint NOT NULL CHECK (home_amount >= 0),
  PRIMARY KEY (tenant_id, match_id, position),
  FOREIGN KEY (tenant_id, match_id) REFERENCES bank_matches
);

CREATE TRIGGER keep BEFORE UPDATE ON money_held FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON money_held FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON money_held EXECUTE FUNCTION refuse_change();

ALTER TABLE money_held ENABLE ROW LEVEL SECURITY;
ALTER TABLE money_held FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON money_held
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON money_held TO accounting_server;

ALTER TABLE accounts DROP CONSTRAINT accounts_role_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_check
  CHECK (role IN ('opening_balances', 'tax', 'tax_pending', 'tax_rounding', 'receivable', 'payable', 'gateway_clearing', 'sales', 'fx_clearing', 'fx_result', 'transfers', 'money_held')) NOT VALID;
