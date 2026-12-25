CREATE TABLE opening_days (
  tenant_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  worked_on date NOT NULL,
  day text NOT NULL CHECK (day IN ('worked', 'paid-leave')),
  hours_hundredths smallint NOT NULL CHECK (hours_hundredths BETWEEN 1 AND 2400),
  import_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, employment_id, worked_on, day),
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments,
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON opening_days FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON opening_days EXECUTE FUNCTION refuse_change();

ALTER TABLE opening_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE opening_days FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON opening_days
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON opening_days TO payroll_nz_server;

ALTER TABLE imports DROP CONSTRAINT imports_kind_check;
ALTER TABLE imports ADD CHECK (kind IN ('employees', 'employments', 'declarations', 'terms', 'opening-pay', 'opening-days'));
