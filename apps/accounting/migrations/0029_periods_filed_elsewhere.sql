CREATE TABLE tax_returns (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  registration_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  state text NOT NULL CHECK (state = 'external'),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, registration_id, period_end),
  FOREIGN KEY (tenant_id, registration_id) REFERENCES tax_registrations,
  CHECK (period_start <= period_end)
);

CREATE TABLE return_items (
  tenant_id uuid NOT NULL,
  return_id uuid NOT NULL,
  due_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, due_id),
  FOREIGN KEY (tenant_id, return_id) REFERENCES tax_returns,
  FOREIGN KEY (tenant_id, due_id) REFERENCES tax_dues
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON tax_returns FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON tax_returns EXECUTE FUNCTION refuse_change();
ALTER TABLE tax_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_returns FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON tax_returns
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON return_items FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON return_items EXECUTE FUNCTION refuse_change();
ALTER TABLE return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON return_items
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON tax_returns, return_items TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named', 'file_imported', 'upload_removed',
  'line_excluded', 'line_included', 'tax_filed')) NOT VALID;
