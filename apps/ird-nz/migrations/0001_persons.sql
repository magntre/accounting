CREATE FUNCTION current_tenant_id() RETURNS uuid LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF nullif(current_setting('app.tenant_id', true), '') IS NULL THEN
    RAISE EXCEPTION 'app.tenant_id is not set';
  END IF;
  RETURN current_setting('app.tenant_id')::uuid;
END
$$;

CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed', TG_OP, TG_TABLE_NAME;
END
$$;

CREATE TABLE persons (
  tenant_id uuid NOT NULL,
  ref text COLLATE "C" NOT NULL CHECK (ref ~ '^[A-Za-z0-9_.:/-]{1,128}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  registered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, ref)
);

CREATE TABLE person_events (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  person_ref text COLLATE "C" NOT NULL,
  kind text NOT NULL CHECK (kind IN ('person-registered', 'person-renamed')),
  name text NOT NULL,
  made_by text NOT NULL CHECK (char_length(made_by) BETWEEN 1 AND 200),
  made_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_ref) REFERENCES persons
);

CREATE TRIGGER keep BEFORE DELETE ON persons FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keys BEFORE UPDATE OF tenant_id, ref, registered_at ON persons FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON persons EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON person_events FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON person_events EXECUTE FUNCTION refuse_change();

ALTER TABLE persons ENABLE ROW LEVEL SECURITY;
ALTER TABLE persons FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON persons
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
ALTER TABLE person_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE person_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON person_events
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON persons, person_events TO ird_nz_server;
GRANT UPDATE (name) ON persons TO ird_nz_server;
