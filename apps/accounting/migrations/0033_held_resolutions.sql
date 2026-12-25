CREATE TABLE held_resolutions (
  tenant_id uuid NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  source_id text NOT NULL,
  content_sha256 text NOT NULL,
  reason text NOT NULL,
  resolution text NOT NULL CHECK (resolution IN ('released', 'dismissed')),
  note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 500),
  by text NOT NULL CHECK (char_length(by) BETWEEN 1 AND 100),
  at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, seq),
  FOREIGN KEY (tenant_id, source_id) REFERENCES sent_invoices
);
CREATE INDEX held_resolutions_invoice ON held_resolutions (tenant_id, source_id, content_sha256);
ALTER TABLE sent_invoices ADD COLUMN held_body bytea;
GRANT UPDATE (held_body) ON sent_invoices TO accounting_server;
CREATE INDEX sent_held ON sent_invoices (tenant_id, source_id) WHERE held_hash IS NOT NULL;

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON held_resolutions FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON held_resolutions EXECUTE FUNCTION refuse_change();

ALTER TABLE held_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE held_resolutions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON held_resolutions
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON held_resolutions TO accounting_server;
