CREATE TABLE set_aside_payments (
  tenant_id uuid NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  source_id text NOT NULL,
  payment_key text NOT NULL,
  terms_sha256 text NOT NULL,
  payment_id text NOT NULL,
  paid_on date NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 500),
  by text NOT NULL CHECK (char_length(by) BETWEEN 1 AND 100),
  at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, seq),
  FOREIGN KEY (tenant_id, source_id) REFERENCES sent_invoices
);
CREATE INDEX set_aside_payments_invoice ON set_aside_payments (tenant_id, source_id);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON set_aside_payments FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON set_aside_payments EXECUTE FUNCTION refuse_change();

ALTER TABLE set_aside_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE set_aside_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON set_aside_payments
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON set_aside_payments TO accounting_server;
