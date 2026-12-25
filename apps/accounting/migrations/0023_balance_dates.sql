CREATE TABLE balance_dates (
  tenant_id uuid NOT NULL REFERENCES books,
  starts_on date NOT NULL,
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, starts_on)
);

ALTER TABLE tax_settings NO FORCE ROW LEVEL SECURITY;
INSERT INTO balance_dates (tenant_id, starts_on, month) SELECT tenant_id, starts_on, balance_month FROM tax_settings;
ALTER TABLE tax_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE tax_settings DROP COLUMN balance_month;

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON balance_dates FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON balance_dates EXECUTE FUNCTION refuse_change();

ALTER TABLE balance_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE balance_dates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON balance_dates
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON balance_dates TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set')) NOT VALID;
