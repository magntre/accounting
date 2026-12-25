CREATE TABLE pay_runs (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  pay_cycle text NOT NULL CHECK (pay_cycle IN ('weekly', 'fortnightly', 'four-weekly', 'monthly')),
  period_from date NOT NULL,
  period_to date NOT NULL CHECK (period_to >= period_from),
  pay_date date NOT NULL CHECK (pay_date >= period_from),
  replaces uuid,
  without_hours uuid[] NOT NULL,
  calculated_on date NOT NULL,
  calculated_by uuid NOT NULL,
  calculated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, pay_cycle, period_from, period_to, id),
  UNIQUE (tenant_id, replaces),
  FOREIGN KEY (tenant_id, pay_cycle, period_from, period_to, replaces)
    REFERENCES pay_runs (tenant_id, pay_cycle, period_from, period_to, id),
  FOREIGN KEY (tenant_id, calculated_by) REFERENCES users
);

CREATE INDEX pay_runs_by_period ON pay_runs (tenant_id, period_to);

CREATE TABLE pay_run_pays (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  pay jsonb NOT NULL,
  hours_ids uuid[] NOT NULL,
  leave_ids uuid[] NOT NULL,
  PRIMARY KEY (tenant_id, run_id, employment_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_runs,
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments
);

CREATE TABLE pay_run_approvals (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  own_entry boolean NOT NULL,
  PRIMARY KEY (tenant_id, run_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_runs,
  FOREIGN KEY (tenant_id, approved_by) REFERENCES users
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_runs FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_runs EXECUTE FUNCTION refuse_change();

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_pays FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_pays EXECUTE FUNCTION refuse_change();

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_approvals FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_approvals EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_runs
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE pay_run_pays ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_pays FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_pays
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE pay_run_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_approvals
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON pay_runs, pay_run_pays, pay_run_approvals TO payroll_nz_server;
