CREATE TABLE switches (
  tenant_id uuid NOT NULL PRIMARY KEY,
  switches_on date NOT NULL,
  import_id uuid NOT NULL,
  FOREIGN KEY (tenant_id) REFERENCES employers,
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports
);

CREATE TABLE opening_pay (
  tenant_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  line smallint NOT NULL CHECK (line > 0),
  import_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  earned_on date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('time-worked', 'paid-leave', 'other-pay', 'reimbursement', 'employer-superannuation', 'acc-weekly-compensation', 'cash-up')),
  amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
  contractual boolean NOT NULL,
  regular boolean NOT NULL,
  PRIMARY KEY (tenant_id, employment_id, line),
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments,
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports,
  CHECK (earned_on BETWEEN period_start AND period_end)
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON switches FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON switches EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON opening_pay FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON opening_pay EXECUTE FUNCTION refuse_change();

ALTER TABLE switches ENABLE ROW LEVEL SECURITY;
ALTER TABLE switches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON switches
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE opening_pay ENABLE ROW LEVEL SECURITY;
ALTER TABLE opening_pay FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON opening_pay
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON switches, opening_pay TO payroll_nz_server;

ALTER TABLE imports DROP CONSTRAINT imports_kind_check;
ALTER TABLE imports ADD CHECK (kind IN ('employees', 'employments', 'declarations', 'terms', 'opening-pay'));
