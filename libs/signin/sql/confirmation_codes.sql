CREATE TABLE confirmation_codes (
  tenant_id uuid NOT NULL,
  change_id uuid NOT NULL,
  user_id uuid NOT NULL,
  code_sha256 bytea NOT NULL CHECK (length(code_sha256) = 32),
  tries integer NOT NULL DEFAULT 0 CHECK (tries BETWEEN 0 AND 5),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (tenant_id, change_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

ALTER TABLE confirmation_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE confirmation_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON confirmation_codes
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
