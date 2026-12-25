CREATE TABLE declarations (
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  received date NOT NULL,
  dated date NOT NULL CHECK (dated <= received),
  import_id uuid NOT NULL,
  tax_code text NOT NULL CHECK (char_length(tax_code) BETWEEN 1 AND 10),
  kiwisaver text NOT NULL CHECK (kiwisaver IN ('member', 'to-be-enrolled', 'not-a-member')),
  kiwisaver_rate text CHECK (char_length(kiwisaver_rate) BETWEEN 1 AND 10),
  esct_cents bigint CHECK (esct_cents >= 0),
  PRIMARY KEY (tenant_id, employee_id, received),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees,
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports,
  CHECK ((kiwisaver = 'not-a-member') = (kiwisaver_rate IS NULL)),
  CHECK ((kiwisaver = 'not-a-member') = (esct_cents IS NULL))
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON declarations FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON declarations EXECUTE FUNCTION refuse_change();

ALTER TABLE declarations ENABLE ROW LEVEL SECURITY;
ALTER TABLE declarations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON declarations
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON declarations TO payroll_nz_server;

ALTER TABLE imports DROP CONSTRAINT imports_kind_check;
ALTER TABLE imports ADD CHECK (kind IN ('employees', 'employments', 'declarations'));
