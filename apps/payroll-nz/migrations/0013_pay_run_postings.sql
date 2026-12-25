CREATE TABLE pay_run_postings (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  posting jsonb NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, run_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_run_approvals
);

CREATE TABLE pay_run_posting_answers (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  number bigint GENERATED ALWAYS AS IDENTITY,
  state text NOT NULL CHECK (state IN ('SAVED', 'HELD', 'BOOKED', 'REFUSED', 'NOT_SAVED')),
  reason text NOT NULL,
  booked_date date,
  reversal_date date,
  answered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, run_id, number),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_run_postings
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_postings FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_postings EXECUTE FUNCTION refuse_change();

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_posting_answers FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_posting_answers EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_run_postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_postings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_postings
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE pay_run_posting_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_posting_answers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_posting_answers
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON pay_run_postings, pay_run_posting_answers TO payroll_nz_server;
