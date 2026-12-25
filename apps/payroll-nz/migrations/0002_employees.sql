CREATE TABLE imports (
  tenant_id uuid NOT NULL REFERENCES employers,
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('employees')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  imported_by text NOT NULL CHECK (char_length(imported_by) BETWEEN 1 AND 100),
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE employees (
  tenant_id uuid NOT NULL REFERENCES employers,
  id uuid NOT NULL,
  code text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 20),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  born date NOT NULL,
  ird_state text NOT NULL CHECK (ird_state IN ('given-and-valid', 'not-given')),
  ird_last_digits text CHECK (ird_last_digits ~ '^[0-9]{3}$'),
  ird_reference text CHECK (ird_reference ~ '^[A-Za-z0-9._:-]{1,64}$' AND translate(ird_reference, '._:-', '') !~ '[0-9]{8}'),
  bank_state text NOT NULL CHECK (bank_state IN ('given-and-valid', 'not-given')),
  bank_last_digits text CHECK (bank_last_digits ~ '^[0-9]{4}$'),
  bank_reference text CHECK (bank_reference ~ '^[A-Za-z0-9._:-]{1,64}$' AND translate(bank_reference, '._:-', '') !~ '[0-9]{8}'),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (num_nulls(ird_last_digits, ird_reference) = CASE ird_state WHEN 'not-given' THEN 2 ELSE 0 END),
  CHECK (num_nulls(bank_last_digits, bank_reference) = CASE bank_state WHEN 'not-given' THEN 2 ELSE 0 END)
);

CREATE TABLE events (
  tenant_id uuid NOT NULL,
  import_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('employee-added', 'employee-changed')),
  changed text[] NOT NULL,
  PRIMARY KEY (tenant_id, import_id, employee_id),
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON imports FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON imports EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE DELETE ON employees FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keys BEFORE UPDATE OF tenant_id, id, code, born ON employees FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON employees EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON events FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON events EXECUTE FUNCTION refuse_change();

ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON imports
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE employees FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON employees
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON events
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON imports, employees, events TO payroll_nz_server;
GRANT UPDATE (name, ird_state, ird_last_digits, ird_reference, bank_state, bank_last_digits, bank_reference)
  ON employees TO payroll_nz_server;
