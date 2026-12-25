CREATE TABLE leave (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  employment_id uuid NOT NULL,
  taken_on date NOT NULL,
  replaces uuid,
  kind text NOT NULL CHECK (kind IN ('annual', 'public-holiday', 'alternative', 'sick', 'bereavement', 'family-violence', 'unpaid')),
  hours_hundredths smallint NOT NULL CHECK (hours_hundredths BETWEEN 0 AND 2400),
  entered_by uuid NOT NULL,
  entered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, employment_id, taken_on, id),
  UNIQUE (tenant_id, replaces),
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments,
  FOREIGN KEY (tenant_id, employment_id, taken_on, replaces) REFERENCES leave (tenant_id, employment_id, taken_on, id),
  FOREIGN KEY (tenant_id, entered_by) REFERENCES users,
  CHECK (replaces IS NOT NULL OR hours_hundredths > 0)
);

CREATE UNIQUE INDEX leave_first_of_day ON leave (tenant_id, employment_id, taken_on) WHERE replaces IS NULL;
CREATE INDEX leave_by_day ON leave (tenant_id, taken_on);

CREATE TABLE leave_approvals (
  tenant_id uuid NOT NULL,
  leave_id uuid NOT NULL,
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  own_entry boolean NOT NULL,
  PRIMARY KEY (tenant_id, leave_id),
  FOREIGN KEY (tenant_id, leave_id) REFERENCES leave,
  FOREIGN KEY (tenant_id, approved_by) REFERENCES users
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON leave FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON leave EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON leave_approvals FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON leave_approvals EXECUTE FUNCTION refuse_change();

ALTER TABLE leave ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON leave
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE leave_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON leave_approvals
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON leave, leave_approvals TO payroll_nz_server;
