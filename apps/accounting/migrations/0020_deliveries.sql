CREATE TABLE sent_invoices (
  tenant_id uuid NOT NULL,
  source_id text NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 128),
  newest_sent_at bigint,
  accepted jsonb,
  held_hash text,
  held_reason text,
  held_envelope boolean,
  PRIMARY KEY (tenant_id, source_id),
  CHECK (num_nulls(held_hash, held_reason, held_envelope) IN (0, 3))
);

CREATE TABLE deliveries (
  tenant_id uuid NOT NULL,
  source_id text NOT NULL,
  body_sha256 bytea NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('ACCEPTED', 'UNCHANGED', 'STALE', 'HELD')),
  reason text NOT NULL,
  body text NOT NULL,
  caller text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  repeats integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, source_id, body_sha256, outcome, reason),
  FOREIGN KEY (tenant_id, source_id) REFERENCES sent_invoices
);

CREATE TRIGGER keep BEFORE DELETE ON deliveries FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON deliveries EXECUTE FUNCTION refuse_change();

ALTER TABLE sent_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE sent_invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON sent_invoices
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON deliveries
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON sent_invoices, deliveries TO accounting_server;
GRANT UPDATE (newest_sent_at, accepted, held_hash, held_reason, held_envelope) ON sent_invoices TO accounting_server;
GRANT UPDATE (repeats) ON deliveries TO accounting_server;
