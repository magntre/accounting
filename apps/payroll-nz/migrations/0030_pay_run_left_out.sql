CREATE TABLE pay_run_left_out (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  reason text NOT NULL,
  note text CHECK (char_length(note) BETWEEN 1 AND 200),
  PRIMARY KEY (tenant_id, run_id, employment_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_runs,
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_left_out
  FOR EACH ROW EXECUTE FUNCTION refuse_change_but_throwing_away_a_draft('run_id');
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_left_out EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_run_left_out ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_left_out FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_left_out
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT, DELETE ON pay_run_left_out TO payroll_nz_server;
