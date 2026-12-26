CREATE TABLE compare_matchings (
  tenant_id uuid PRIMARY KEY REFERENCES books,
  matching jsonb NOT NULL CHECK (jsonb_typeof(matching) = 'object'),
  user_id uuid NOT NULL,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

ALTER TABLE compare_matchings ENABLE ROW LEVEL SECURITY;
ALTER TABLE compare_matchings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON compare_matchings
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON compare_matchings TO accounting_server;
GRANT UPDATE (matching, user_id) ON compare_matchings TO accounting_server;
