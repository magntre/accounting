CREATE TABLE hours (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  employment_id uuid NOT NULL,
  worked_on date NOT NULL,
  replaces uuid,
  ordinary_hundredths smallint NOT NULL CHECK (ordinary_hundredths >= 0),
  overtime_hundredths smallint NOT NULL CHECK (overtime_hundredths >= 0),
  entered_by uuid NOT NULL,
  entered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, employment_id, worked_on, id),
  UNIQUE (tenant_id, replaces),
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments,
  FOREIGN KEY (tenant_id, employment_id, worked_on, replaces) REFERENCES hours (tenant_id, employment_id, worked_on, id),
  FOREIGN KEY (tenant_id, entered_by) REFERENCES users,
  CHECK (ordinary_hundredths + overtime_hundredths <= 2400),
  CHECK (replaces IS NOT NULL OR ordinary_hundredths + overtime_hundredths > 0)
);

CREATE UNIQUE INDEX hours_first_of_day ON hours (tenant_id, employment_id, worked_on) WHERE replaces IS NULL;
CREATE INDEX hours_by_day ON hours (tenant_id, worked_on);

CREATE TABLE hours_approvals (
  tenant_id uuid NOT NULL,
  hours_id uuid NOT NULL,
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  own_entry boolean NOT NULL,
  PRIMARY KEY (tenant_id, hours_id),
  FOREIGN KEY (tenant_id, hours_id) REFERENCES hours,
  FOREIGN KEY (tenant_id, approved_by) REFERENCES users
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON hours FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON hours EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON hours_approvals FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON hours_approvals EXECUTE FUNCTION refuse_change();

ALTER TABLE hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE hours FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON hours
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE hours_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE hours_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON hours_approvals
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON hours, hours_approvals TO payroll_nz_server;
