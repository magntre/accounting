CREATE TABLE employments (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  employee_id uuid NOT NULL,
  role text NOT NULL CHECK (char_length(role) BETWEEN 1 AND 100),
  starts date NOT NULL,
  ends date CHECK (ends >= starts),
  end_reason text CHECK (char_length(end_reason) BETWEEN 1 AND 200),
  continues_id uuid,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, employee_id, role, starts),
  UNIQUE (tenant_id, employee_id, id),
  UNIQUE (tenant_id, continues_id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees,
  FOREIGN KEY (tenant_id, employee_id, continues_id) REFERENCES employments (tenant_id, employee_id, id),
  CHECK ((ends IS NULL) = (end_reason IS NULL))
);

CREATE FUNCTION refuse_second_end() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ends IS NOT NULL THEN
    RAISE EXCEPTION 'the end of an employment is set once';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER keep BEFORE DELETE ON employments FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keys BEFORE UPDATE OF tenant_id, id, employee_id, role, starts, continues_id ON employments
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER once BEFORE UPDATE ON employments FOR EACH ROW EXECUTE FUNCTION refuse_second_end();
CREATE TRIGGER empty BEFORE TRUNCATE ON employments EXECUTE FUNCTION refuse_change();

ALTER TABLE employments ENABLE ROW LEVEL SECURITY;
ALTER TABLE employments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON employments
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON employments TO payroll_nz_server;
GRANT UPDATE (ends, end_reason) ON employments TO payroll_nz_server;

ALTER TABLE imports DROP CONSTRAINT imports_kind_check;
ALTER TABLE imports ADD CHECK (kind IN ('employees', 'employments'));

ALTER TABLE events DROP CONSTRAINT events_pkey;
ALTER TABLE events DROP CONSTRAINT events_kind_check;
ALTER TABLE events ADD COLUMN employment_id uuid;
ALTER TABLE events ADD CHECK (kind IN ('employee-added', 'employee-changed', 'employment-added', 'employment-ended'));
ALTER TABLE events ADD UNIQUE NULLS NOT DISTINCT (tenant_id, import_id, employee_id, employment_id);
ALTER TABLE events ADD FOREIGN KEY (tenant_id, employee_id, employment_id)
  REFERENCES employments (tenant_id, employee_id, id) NOT VALID;
