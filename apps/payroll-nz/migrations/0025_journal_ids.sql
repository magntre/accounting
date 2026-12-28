CREATE TABLE pay_run_journal_ids (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  number integer NOT NULL CHECK (number > 0),
  journal_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, run_id, number),
  UNIQUE (tenant_id, journal_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES pay_run_approvals
);

ALTER TABLE pay_run_posting_answers ADD COLUMN journal_id uuid;

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_run_journal_ids FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_run_journal_ids EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_run_journal_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_journal_ids FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_run_journal_ids
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON pay_run_journal_ids TO payroll_nz_server;
GRANT SELECT ON pay_run_journal_ids TO payroll_nz_sender;
