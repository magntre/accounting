CREATE TABLE bank_uploads (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  bank_account_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('file', 'feed')),
  file_sha256 bytea CHECK (octet_length(file_sha256) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, id, bank_account_id),
  FOREIGN KEY (tenant_id, bank_account_id) REFERENCES bank_accounts,
  CHECK ((source = 'file') = (file_sha256 IS NOT NULL))
);

CREATE TABLE bank_lines (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  bank_account_id uuid NOT NULL,
  upload_id uuid NOT NULL,
  file_row integer CHECK (file_row > 0),
  file_sha256 bytea CHECK (octet_length(file_sha256) = 32),
  excluded_reason text CHECK (char_length(excluded_reason) BETWEEN 1 AND 200 AND excluded_reason !~ '[[:cntrl:]]'),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, id, bank_account_id),
  FOREIGN KEY (tenant_id, upload_id, bank_account_id) REFERENCES bank_uploads (tenant_id, id, bank_account_id),
  CHECK ((file_row IS NULL) = (file_sha256 IS NULL))
);

CREATE UNIQUE INDEX bank_lines_file_row ON bank_lines (tenant_id, bank_account_id, file_sha256, file_row)
  WHERE removed_at IS NULL;
CREATE INDEX bank_lines_of_upload ON bank_lines (tenant_id, upload_id);

CREATE TABLE bank_line_versions (
  tenant_id uuid NOT NULL,
  line_id uuid NOT NULL,
  bank_account_id uuid NOT NULL,
  number integer NOT NULL CHECK (number > 0),
  line_date date NOT NULL,
  amount bigint NOT NULL CHECK (amount <> 0),
  currency text NOT NULL CHECK (char_length(currency) <= 16 AND currency ~ '^[A-Z][A-Z0-9]*([._-][A-Z0-9]+)*$'),
  description text NOT NULL CHECK (char_length(description) <= 500 AND description !~ '[[:cntrl:]]'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, line_id, number),
  FOREIGN KEY (tenant_id, line_id, bank_account_id) REFERENCES bank_lines (tenant_id, id, bank_account_id)
);

CREATE INDEX bank_line_versions_by_date ON bank_line_versions (tenant_id, bank_account_id, line_date, amount);

CREATE TABLE bank_line_ids (
  tenant_id uuid NOT NULL,
  bank_account_id uuid NOT NULL,
  external_id text NOT NULL CHECK (char_length(external_id) BETWEEN 1 AND 200 AND external_id !~ '[[:cntrl:]]'),
  line_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, bank_account_id, external_id),
  FOREIGN KEY (tenant_id, line_id, bank_account_id) REFERENCES bank_lines (tenant_id, id, bank_account_id)
);

CREATE FUNCTION keep_bank_upload() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - 'removed_at' IS DISTINCT FROM to_jsonb(OLD) - 'removed_at' OR OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a bank upload is only removed, once';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION keep_bank_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - '{excluded_reason,removed_at}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{excluded_reason,removed_at}'::text[]
    OR OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a bank line is only excluded, included or removed';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER keep BEFORE UPDATE ON bank_uploads FOR EACH ROW EXECUTE FUNCTION keep_bank_upload();
CREATE TRIGGER remove BEFORE DELETE ON bank_uploads FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON bank_uploads EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE ON bank_lines FOR EACH ROW EXECUTE FUNCTION keep_bank_line();
CREATE TRIGGER remove BEFORE DELETE ON bank_lines FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON bank_lines EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON bank_line_versions FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON bank_line_versions EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON bank_line_ids FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON bank_line_ids EXECUTE FUNCTION refuse_change();

ALTER TABLE bank_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_uploads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bank_uploads
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON bank_uploads TO accounting_server;
GRANT UPDATE (removed_at) ON bank_uploads TO accounting_server;

ALTER TABLE bank_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bank_lines
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON bank_lines TO accounting_server;
GRANT UPDATE (excluded_reason, removed_at) ON bank_lines TO accounting_server;

ALTER TABLE bank_line_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_line_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bank_line_versions
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON bank_line_versions TO accounting_server;

ALTER TABLE bank_line_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_line_ids FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bank_line_ids
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON bank_line_ids TO accounting_server;
