CREATE TABLE pay_elsewhere (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  employment_id uuid NOT NULL,
  period_from date NOT NULL,
  period_to date NOT NULL,
  replaces uuid,
  record jsonb,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE NULLS NOT DISTINCT (tenant_id, employment_id, period_from, period_to, replaces),
  UNIQUE (tenant_id, replaces),
  UNIQUE (tenant_id, employment_id, period_from, period_to, id),
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments,
  FOREIGN KEY (tenant_id, employment_id, period_from, period_to, replaces)
    REFERENCES pay_elsewhere (tenant_id, employment_id, period_from, period_to, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES users,
  CHECK (period_to >= period_from),
  CHECK (record IS NOT NULL OR replaces IS NOT NULL)
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON pay_elsewhere FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON pay_elsewhere EXECUTE FUNCTION refuse_change();

ALTER TABLE pay_elsewhere ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_elsewhere FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON pay_elsewhere
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON pay_elsewhere TO payroll_nz_server;
