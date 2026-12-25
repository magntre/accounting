CREATE TABLE terms (
  tenant_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  dated date NOT NULL,
  import_id uuid NOT NULL,
  pay_fixed_by text NOT NULL CHECK (pay_fixed_by IN ('hour-or-piece', 'day', 'week', 'other')),
  rate_cents bigint NOT NULL CHECK (rate_cents > 0),
  rate_per text NOT NULL CHECK (rate_per IN ('hour', 'day', 'week', 'fortnight', 'four-weeks', 'month', 'year')),
  pay_cycle text NOT NULL CHECK (pay_cycle IN ('weekly', 'fortnightly', 'four-weekly', 'monthly')),
  work_pattern text NOT NULL CHECK (char_length(work_pattern) BETWEEN 1 AND 100),
  week_day_hundredths smallint CHECK (week_day_hundredths BETWEEN 1 AND 700),
  day_hour_hundredths smallint CHECK (day_hour_hundredths BETWEEN 1 AND 2400),
  agreed_by text CHECK (char_length(agreed_by) BETWEEN 1 AND 100),
  agreed_on date,
  holiday_region text NOT NULL CHECK (char_length(holiday_region) BETWEEN 1 AND 30),
  PRIMARY KEY (tenant_id, employment_id, dated),
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments,
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports,
  CHECK ((pay_fixed_by = 'hour-or-piece') = (rate_per = 'hour')),
  CHECK ((agreed_by IS NULL) = (week_day_hundredths IS NULL AND day_hour_hundredths IS NULL)),
  CHECK ((agreed_on IS NULL) = (agreed_by IS NULL))
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON terms FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON terms EXECUTE FUNCTION refuse_change();

ALTER TABLE terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE terms FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON terms
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON terms TO payroll_nz_server;

ALTER TABLE imports DROP CONSTRAINT imports_kind_check;
ALTER TABLE imports ADD CHECK (kind IN ('employees', 'employments', 'declarations', 'terms'));
