CREATE TABLE pay_run_journals (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  lines jsonb NOT NULL,
  PRIMARY KEY (tenant_id, run_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_run_approvals
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_journals FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_journals EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_run_journals ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_journals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_journals
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON pay_run_journals TO payroll_nz_server;

GRANT SELECT ON public.schema_migrations TO payroll_nz_sender;
GRANT SELECT (tenant_id, id, replaces, pay_date, calculated_at) ON pay_runs TO payroll_nz_sender;
GRANT SELECT (tenant_id, run_id) ON pay_run_approvals TO payroll_nz_sender;
GRANT SELECT ON pay_run_journals TO payroll_nz_sender;
GRANT SELECT, INSERT ON pay_run_postings, pay_run_posting_answers TO payroll_nz_sender;
