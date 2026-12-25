ALTER TABLE accounts DROP CONSTRAINT accounts_tenant_id_role_key;
CREATE UNIQUE INDEX accounts_one_role ON accounts (tenant_id, role) WHERE role <> 'gateway_clearing';
ALTER TABLE accounts DROP CONSTRAINT accounts_role_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_check
  CHECK (role IN ('opening_balances', 'tax', 'tax_pending', 'receivable', 'payable', 'gateway_clearing')) NOT VALID;

CREATE TABLE gateways (
  tenant_id uuid NOT NULL,
  gateway text NOT NULL CHECK (gateway ~ '^[a-z0-9-]{1,32}$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  account_id uuid NOT NULL,
  set_at timestamptz NOT NULL,
  set_by text NOT NULL CHECK (char_length(set_by) BETWEEN 1 AND 100),
  PRIMARY KEY (tenant_id, gateway, currency, seq),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON gateways FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON gateways EXECUTE FUNCTION refuse_change();

ALTER TABLE gateways ENABLE ROW LEVEL SECURITY;
ALTER TABLE gateways FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON gateways
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON gateways TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set')) NOT VALID;
