CREATE TABLE working_day_answers (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  employment_id uuid NOT NULL,
  day date NOT NULL,
  replaces uuid,
  working boolean NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200 AND reason !~ '[[:cntrl:]]'),
  confirmed_by uuid NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, employment_id, day, id),
  UNIQUE (tenant_id, replaces),
  FOREIGN KEY (tenant_id, employment_id) REFERENCES employments,
  FOREIGN KEY (tenant_id, employment_id, day, replaces) REFERENCES working_day_answers (tenant_id, employment_id, day, id),
  FOREIGN KEY (tenant_id, confirmed_by) REFERENCES users
);

CREATE UNIQUE INDEX working_day_answers_first ON working_day_answers (tenant_id, employment_id, day) WHERE replaces IS NULL;

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON working_day_answers FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON working_day_answers EXECUTE FUNCTION refuse_change();

ALTER TABLE working_day_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE working_day_answers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON working_day_answers
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON working_day_answers TO payroll_nz_server;
