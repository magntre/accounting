CREATE TABLE holiday_pay_agreements (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  employment_id uuid NOT NULL,
  replaces uuid,
  agreed_on date,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, employment_id, id),
  UNIQUE (tenant_id, replaces),
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments,
  FOREIGN KEY (tenant_id, employment_id, replaces) REFERENCES holiday_pay_agreements (tenant_id, employment_id, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES users,
  CHECK (agreed_on IS NOT NULL OR replaces IS NOT NULL)
);

CREATE UNIQUE INDEX holiday_pay_agreements_first ON holiday_pay_agreements (tenant_id, employment_id) WHERE replaces IS NULL;

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON holiday_pay_agreements FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON holiday_pay_agreements EXECUTE FUNCTION refuse_change();

ALTER TABLE holiday_pay_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE holiday_pay_agreements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON holiday_pay_agreements
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON holiday_pay_agreements TO payroll_nz_server;
