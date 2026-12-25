ALTER TABLE events RENAME TO employee_events;

CREATE TABLE users (
  tenant_id uuid NOT NULL REFERENCES employers,
  id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100 AND name !~ '[[:cntrl:]]'),
  role text NOT NULL CHECK (role IN ('owner', 'clerk')),
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE identities (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  provider text NOT NULL,
  issuer text NOT NULL,
  subject text NOT NULL,
  email text,
  linked_at timestamptz NOT NULL DEFAULT now(),
  unlinked_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE UNIQUE INDEX identities_one_tenant ON identities (issuer, subject) WHERE unlinked_at IS NULL;

CREATE TABLE link_codes (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  provider text NOT NULL,
  code_sha256 bytea NOT NULL UNIQUE CHECK (length(code_sha256) = 32),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE TABLE sessions (
  tenant_id uuid NOT NULL,
  token_sha256 bytea NOT NULL UNIQUE CHECK (length(token_sha256) = 32),
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, token_sha256),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE INDEX sessions_of_user ON sessions (tenant_id, user_id);

CREATE TABLE events (
  tenant_id uuid NOT NULL REFERENCES employers,
  id uuid NOT NULL,
  at timestamptz NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  user_id uuid,
  operator text CHECK (char_length(operator) BETWEEN 1 AND 100),
  action text NOT NULL CHECK (action IN ('user_added', 'code_issued', 'linked', 'unlinked', 'disabled',
    'signed_in', 'signed_out', 'change_confirmed', 'refused')),
  subject uuid,
  reason text CHECK (reason ~ '^[a-z_]{1,40}$'),
  PRIMARY KEY (tenant_id, id),
  CHECK (num_nonnulls(user_id, operator) = 1),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON events FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON events EXECUTE FUNCTION refuse_change();

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON users
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON events
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON identities
  USING (tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::uuid))
  WITH CHECK (tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::uuid));
CREATE POLICY lookup ON identities FOR SELECT
  USING (unlinked_at IS NULL AND issuer || ' ' || subject = (SELECT nullif(current_setting('app.lookup', true), '')));

ALTER TABLE link_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE link_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON link_codes
  USING (tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::uuid))
  WITH CHECK (tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::uuid));
CREATE POLICY lookup ON link_codes FOR SELECT
  USING (used_at IS NULL AND code_sha256 = (SELECT decode(nullif(current_setting('app.lookup', true), ''), 'hex')));

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON sessions
  USING (tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::uuid))
  WITH CHECK (tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::uuid));
CREATE POLICY lookup ON sessions FOR SELECT
  USING (token_sha256 = (SELECT decode(nullif(current_setting('app.lookup', true), ''), 'hex')));

GRANT SELECT, INSERT ON users, identities, link_codes, sessions, events TO payroll_nz_server;
GRANT UPDATE (disabled_at) ON users TO payroll_nz_server;
GRANT UPDATE (unlinked_at) ON identities TO payroll_nz_server;
GRANT UPDATE (provider, code_sha256, expires_at, used_at) ON link_codes TO payroll_nz_server;
GRANT UPDATE (seen_at) ON sessions TO payroll_nz_server;
GRANT DELETE ON sessions TO payroll_nz_server;
