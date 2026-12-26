CREATE TABLE summary_layouts (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  widgets jsonb NOT NULL CHECK (jsonb_typeof(widgets) = 'array'),
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

ALTER TABLE summary_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE summary_layouts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON summary_layouts
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON summary_layouts TO accounting_server;
GRANT UPDATE (widgets) ON summary_layouts TO accounting_server;
