ALTER TABLE accounts DROP CONSTRAINT accounts_role_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_check
  CHECK (role IN ('opening_balances', 'tax', 'tax_pending', 'receivable', 'payable', 'gateway_clearing', 'sales')) NOT VALID;

ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check
  CHECK (kind IN ('opening', 'reversal', 'bank', 'invoice', 'payment')) NOT VALID;

ALTER TABLE documents ADD COLUMN source_id text CHECK (char_length(source_id) BETWEEN 1 AND 128);
ALTER TABLE documents ADD CONSTRAINT documents_sent_stay CHECK (source_id IS NULL OR removed_at IS NULL) NOT VALID;

CREATE INDEX postings_opening ON postings (tenant_id) WHERE kind = 'opening';
CREATE UNIQUE INDEX documents_source ON documents (tenant_id, source_id) WHERE source_id IS NOT NULL;
CREATE UNIQUE INDEX documents_sent_number ON documents (tenant_id, number) WHERE source_id IS NOT NULL;

CREATE TABLE invoice_payments (
  tenant_id uuid NOT NULL,
  gateway text NOT NULL CHECK (char_length(gateway) BETWEEN 1 AND 64),
  payment_id text NOT NULL CHECK (char_length(payment_id) BETWEEN 1 AND 128),
  document_id uuid NOT NULL,
  posting_id uuid NOT NULL,
  paid_on date NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  PRIMARY KEY (tenant_id, gateway, payment_id),
  FOREIGN KEY (tenant_id, document_id) REFERENCES documents,
  FOREIGN KEY (tenant_id, posting_id) REFERENCES postings
);
CREATE INDEX invoice_payments_of_document ON invoice_payments (tenant_id, document_id);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON invoice_payments FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON invoice_payments EXECUTE FUNCTION refuse_change();

ALTER TABLE invoice_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON invoice_payments
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON invoice_payments TO accounting_server;
