ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check CHECK (kind IN ('opening', 'reversal', 'bank', 'invoice', 'payment', 'return')) NOT VALID;

ALTER TABLE accounts DROP CONSTRAINT accounts_role_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_check
  CHECK (role IN ('opening_balances', 'tax', 'tax_pending', 'tax_rounding', 'receivable', 'payable', 'gateway_clearing', 'sales')) NOT VALID;

CREATE TABLE return_previews (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  registration_id uuid NOT NULL,
  period_end date NOT NULL,
  due_ids uuid[] NOT NULL,
  late_reasons jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, registration_id) REFERENCES tax_registrations
);
CREATE INDEX return_previews_by_period ON return_previews (tenant_id, registration_id, period_end);

ALTER TABLE tax_returns ADD COLUMN boxes jsonb;
ALTER TABLE tax_returns ADD COLUMN filed_on date;
ALTER TABLE tax_returns ADD COLUMN reference text CHECK (char_length(reference) BETWEEN 1 AND 100);
ALTER TABLE tax_returns ADD COLUMN note text CHECK (char_length(note) BETWEEN 1 AND 500);
ALTER TABLE tax_returns DROP CONSTRAINT tax_returns_state_check;
ALTER TABLE tax_returns ADD CONSTRAINT tax_returns_state_check CHECK (state IN ('filed', 'external')) NOT VALID;
ALTER TABLE tax_returns ADD CONSTRAINT tax_returns_figures_check
  CHECK ((state = 'filed') = (boxes IS NOT NULL AND filed_on IS NOT NULL)) NOT VALID;

ALTER TABLE return_items ADD COLUMN late_reason text;
ALTER TABLE return_items ADD CONSTRAINT return_items_late_reason_check
  CHECK (char_length(late_reason) BETWEEN 1 AND 50) NOT VALID;

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON return_previews FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON return_previews EXECUTE FUNCTION refuse_change();
ALTER TABLE return_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_previews FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON return_previews
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON return_previews TO accounting_server;
