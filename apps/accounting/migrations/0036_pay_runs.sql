ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check
  CHECK (kind IN ('opening', 'reversal', 'bank', 'invoice', 'payment', 'return', 'pay_run')) NOT VALID;

CREATE TABLE pay_runs (
  tenant_id uuid NOT NULL REFERENCES books,
  id text NOT NULL CHECK (id ~ '^[A-Za-z0-9._-]{1,64}$'),
  content_sha256 text NOT NULL,
  pay_date date NOT NULL,
  currency text NOT NULL,
  caller text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE pay_run_lines (
  tenant_id uuid NOT NULL,
  run_id text NOT NULL,
  role text NOT NULL CHECK (role IN (
    'wages',
    'employer_retirement',
    'tax_payable',
    'employer_contribution_tax_payable',
    'retirement_payable',
    'student_loan_payable',
    'child_support_payable',
    'other_deductions_payable',
    'net_pay_payable')),
  amount bigint NOT NULL CHECK (amount > 0),
  due_date date,
  PRIMARY KEY (tenant_id, run_id, role),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_runs
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_runs FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_runs EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_runs
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_lines FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_lines EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_run_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_lines
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON pay_runs, pay_run_lines TO accounting_server;
