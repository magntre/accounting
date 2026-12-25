CREATE TABLE supply_information (
  tenant_id uuid NOT NULL,
  document_id uuid NOT NULL,
  held_on date NOT NULL,
  PRIMARY KEY (tenant_id, document_id),
  FOREIGN KEY (tenant_id, document_id) REFERENCES documents
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON supply_information FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON supply_information EXECUTE FUNCTION refuse_change();
ALTER TABLE supply_information ENABLE ROW LEVEL SECURITY;
ALTER TABLE supply_information FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON supply_information
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON supply_information TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named',
  'file_imported', 'upload_removed', 'line_excluded', 'line_included', 'tax_filed', 'supply_info_recorded')) NOT VALID;
