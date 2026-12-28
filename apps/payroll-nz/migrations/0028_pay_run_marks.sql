CREATE TABLE pay_run_marks (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paid', 'filed')),
  number int NOT NULL CHECK (number > 0),
  on_date date,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, run_id, kind, number),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_run_approvals,
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES users
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_marks FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_marks EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_run_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_marks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_marks
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON pay_run_marks TO payroll_nz_server;
