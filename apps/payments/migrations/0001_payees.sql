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

CREATE TABLE payees (
  tenant_id uuid NOT NULL,
  ref text COLLATE "C" NOT NULL CHECK (ref ~ '^[A-Za-z0-9_.:/-]{1,128}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  registered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, ref)
);

CREATE TABLE payee_events (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  payee_ref text COLLATE "C" NOT NULL,
  kind text NOT NULL CHECK (kind IN ('payee-registered', 'payee-renamed')),
  name text NOT NULL,
  made_by text NOT NULL CHECK (char_length(made_by) BETWEEN 1 AND 200),
  made_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, payee_ref) REFERENCES payees
);

CREATE TRIGGER keep BEFORE DELETE ON payees FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keys BEFORE UPDATE OF tenant_id, ref, registered_at ON payees FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON payees EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON payee_events FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON payee_events EXECUTE FUNCTION refuse_change();

ALTER TABLE payees ENABLE ROW LEVEL SECURITY;
ALTER TABLE payees FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON payees
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
ALTER TABLE payee_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE payee_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON payee_events
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON payees, payee_events TO payments_server;
GRANT UPDATE (name) ON payees TO payments_server;
