CREATE TABLE pay_run_overpayments (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  answer text NOT NULL CHECK (answer IN ('not-paid', 'paid-back', 'agreed', 'neither')),
  over_cents bigint NOT NULL CHECK (over_cents > 0),
  paid jsonb CHECK ((paid IS NOT NULL) = (answer = 'neither')),
  PRIMARY KEY (tenant_id, run_id, employment_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_run_approvals,
  FOREIGN KEY (tenant_id, run_id, employment_id) REFERENCES pay_run_pays
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_overpayments FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_overpayments EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_run_overpayments ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_overpayments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_overpayments
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON pay_run_overpayments TO payroll_nz_server;
