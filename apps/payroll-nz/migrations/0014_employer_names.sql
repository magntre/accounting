CREATE TABLE employer_names (
  tenant_id uuid NOT NULL,
  id bigint GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES employers
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON employer_names FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON employer_names EXECUTE FUNCTION refuse_change();

ALTER TABLE employer_names ENABLE ROW LEVEL SECURITY;
ALTER TABLE employer_names FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON employer_names
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON employer_names TO payroll_nz_server;

ALTER TABLE pay_runs ADD COLUMN employer_name text;
