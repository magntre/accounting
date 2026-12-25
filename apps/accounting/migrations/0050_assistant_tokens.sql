CREATE TABLE assistant_tokens (
  tenant_id uuid NOT NULL,
  token_sha256 bytea NOT NULL UNIQUE CHECK (length(token_sha256) = 32),
  kind text NOT NULL CHECK (kind IN ('Grant', 'AuthorizationCode', 'AccessToken', 'RefreshToken')),
  grant_sha256 bytea NOT NULL CHECK (length(grant_sha256) = 32),
  user_id uuid NOT NULL,
  data jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (tenant_id, token_sha256),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE INDEX assistant_tokens_of_grant ON assistant_tokens (tenant_id, grant_sha256);
CREATE INDEX assistant_tokens_of_expiry ON assistant_tokens (tenant_id, expires_at);

ALTER TABLE assistant_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON assistant_tokens
  USING (tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::uuid))
  WITH CHECK (tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::uuid));
CREATE POLICY lookup ON assistant_tokens FOR SELECT
  USING (token_sha256 = (SELECT decode(nullif(current_setting('app.lookup', true), ''), 'hex')));

GRANT SELECT, INSERT, DELETE ON assistant_tokens TO accounting_server;
GRANT UPDATE (data, expires_at, used_at) ON assistant_tokens TO accounting_server;
