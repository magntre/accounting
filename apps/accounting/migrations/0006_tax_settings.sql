CREATE TABLE tax_registrations (
  tenant_id uuid NOT NULL REFERENCES books,
  id uuid NOT NULL,
  country text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, country)
);

CREATE TABLE tax_settings (
  tenant_id uuid NOT NULL,
  registration_id uuid NOT NULL,
  starts_on date NOT NULL,
  basis text NOT NULL CHECK (basis IN ('payments', 'invoice', 'hybrid')),
  filing_months integer NOT NULL CHECK (filing_months IN (1, 2, 6)),
  cycle_end_month integer NOT NULL CHECK (cycle_end_month BETWEEN 1 AND 12),
  balance_month integer NOT NULL CHECK (balance_month BETWEEN 1 AND 12),
  rounding text NOT NULL CHECK (rounding IN ('per_line', 'per_total')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, registration_id, starts_on),
  FOREIGN KEY (tenant_id, registration_id) REFERENCES tax_registrations
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON tax_registrations FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON tax_registrations EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON tax_settings FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON tax_settings EXECUTE FUNCTION refuse_change();

ALTER TABLE tax_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_registrations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON tax_registrations
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE tax_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON tax_settings
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON tax_registrations, tax_settings TO accounting_server;

ALTER TABLE accounts DROP CONSTRAINT accounts_role_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_check
  CHECK (role IN ('opening_balances', 'tax', 'tax_pending', 'receivable', 'payable')) NOT VALID;
GRANT UPDATE (role) ON accounts TO accounting_server;

CREATE OR REPLACE FUNCTION keep_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.code, NEW.type, NEW.created_at)
      IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.code, OLD.type, OLD.created_at)
    OR (NEW.role IS DISTINCT FROM OLD.role AND 'opening_balances' IN (OLD.role, NEW.role))
    OR (OLD.role IS NOT NULL AND NEW.role IS DISTINCT FROM OLD.role AND EXISTS (SELECT FROM posting_lines l
      WHERE l.tenant_id = OLD.tenant_id AND l.account_id = OLD.id))
    OR (OLD.ledger_account_id IS NOT NULL AND NEW.ledger_account_id IS DISTINCT FROM OLD.ledger_account_id)
  THEN
    RAISE EXCEPTION 'this part of an account never changes';
  END IF;
  RETURN NEW;
END
$$;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set')) NOT VALID;
