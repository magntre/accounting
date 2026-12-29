CREATE TABLE replaced_values (
  tenant_id uuid NOT NULL,
  id bigint GENERATED ALWAYS AS IDENTITY,
  import_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  employment_id uuid,
  born date,
  ends date,
  end_reason text,
  replaced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE NULLS NOT DISTINCT (tenant_id, import_id, employee_id, employment_id),
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees,
  FOREIGN KEY (tenant_id, employee_id, employment_id) REFERENCES employments (tenant_id, employee_id, id),
  CHECK ((employment_id IS NULL) = (born IS NOT NULL)),
  CHECK ((employment_id IS NULL) = (ends IS NULL)),
  CHECK ((ends IS NULL) = (end_reason IS NULL))
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON replaced_values FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON replaced_values EXECUTE FUNCTION refuse_change();

ALTER TABLE replaced_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE replaced_values FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON replaced_values
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON replaced_values TO payroll_nz_server;

DROP TRIGGER keys ON employees;
CREATE TRIGGER keys BEFORE UPDATE OF tenant_id, id, code ON employees FOR EACH ROW EXECUTE FUNCTION refuse_change();
GRANT UPDATE (born) ON employees TO payroll_nz_server;

DROP TRIGGER once ON employments;
DROP FUNCTION refuse_second_end();

ALTER TABLE employments ADD ends_recorded_at timestamptz;
GRANT UPDATE (ends_recorded_at) ON employments TO payroll_nz_server;
ALTER TABLE pay_runs ALTER calculated_at SET DEFAULT clock_timestamp();

CREATE FUNCTION refuse_unkept() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM replaced_values r
    WHERE r.tenant_id = OLD.tenant_id AND r.replaced_at = now() AND
      CASE TG_TABLE_NAME
        WHEN 'employees' THEN r.employee_id = OLD.id AND r.born = (to_jsonb(OLD) ->> 'born')::date
        ELSE r.employment_id = OLD.id AND r.ends = (to_jsonb(OLD) ->> 'ends')::date AND r.end_reason = to_jsonb(OLD) ->> 'end_reason'
      END
  ) THEN
    RAISE EXCEPTION 'a value on % is replaced only where the old one is kept', TG_TABLE_NAME;
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER kept AFTER UPDATE ON employees DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.born <> NEW.born) EXECUTE FUNCTION refuse_unkept();
CREATE CONSTRAINT TRIGGER kept AFTER UPDATE ON employments DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.ends IS NOT NULL AND (OLD.ends, OLD.end_reason) IS DISTINCT FROM (NEW.ends, NEW.end_reason))
  EXECUTE FUNCTION refuse_unkept();
