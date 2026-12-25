CREATE TABLE opening_leave (
  tenant_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  import_id uuid NOT NULL,
  annual_since date,
  annual_moved text,
  annual_hundredths int CHECK (annual_hundredths >= 0),
  advance_hundredths int NOT NULL CHECK (advance_hundredths >= 0),
  cashed_up_hundredths int NOT NULL CHECK (cashed_up_hundredths >= 0),
  sick_since date,
  sick_moved text,
  sick_hundredths int CHECK (sick_hundredths >= 0),
  alternative_hundredths int NOT NULL CHECK (alternative_hundredths >= 0),
  unpaid_weeks_agreed smallint NOT NULL CHECK (unpaid_weeks_agreed BETWEEN 0 AND 52),
  unpaid_weeks_other smallint NOT NULL CHECK (unpaid_weeks_other BETWEEN 0 AND 52),
  PRIMARY KEY (tenant_id, employment_id),
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments,
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports,
  CHECK ((annual_since IS NULL) = (annual_hundredths IS NULL)),
  CHECK ((sick_since IS NULL) = (sick_hundredths IS NULL))
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON opening_leave FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON opening_leave EXECUTE FUNCTION refuse_change();

ALTER TABLE opening_leave ENABLE ROW LEVEL SECURITY;
ALTER TABLE opening_leave FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON opening_leave
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON opening_leave TO payroll_nz_server;

ALTER TABLE imports DROP CONSTRAINT imports_kind_check;
ALTER TABLE imports ADD CHECK (kind IN ('employees', 'employments', 'declarations', 'terms', 'opening-pay', 'opening-days', 'opening-leave'));
