CREATE TABLE history_imports (
  tenant_id uuid NOT NULL REFERENCES books,
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('tb', 'gl')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  mapping text NOT NULL,
  rows_read integer NOT NULL,
  rows_kept integer NOT NULL,
  imported_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  withdrawn_by text,
  withdrawn_reason text CHECK (char_length(withdrawn_reason) BETWEEN 1 AND 200),
  PRIMARY KEY (tenant_id, id),
  CHECK (starts_on <= ends_on),
  CHECK ((withdrawn_at IS NULL) = (withdrawn_reason IS NULL))
);

CREATE UNIQUE INDEX history_imports_live ON history_imports (tenant_id, kind, ends_on) WHERE withdrawn_at IS NULL;

CREATE TABLE history_files (
  tenant_id uuid NOT NULL,
  import_id uuid NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes bytea NOT NULL CHECK (octet_length(bytes) <= 20971520),
  PRIMARY KEY (tenant_id, import_id),
  FOREIGN KEY (tenant_id, import_id) REFERENCES history_imports
);

CREATE TABLE history_balances (
  tenant_id uuid NOT NULL,
  import_id uuid NOT NULL,
  account_id uuid NOT NULL,
  debit bigint NOT NULL CHECK (debit >= 0),
  credit bigint NOT NULL CHECK (credit >= 0),
  PRIMARY KEY (tenant_id, import_id, account_id),
  FOREIGN KEY (tenant_id, import_id) REFERENCES history_imports,
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts
);

CREATE TABLE history_lines (
  tenant_id uuid NOT NULL,
  import_id uuid NOT NULL,
  row integer NOT NULL,
  line_date date NOT NULL,
  account_id uuid NOT NULL,
  description text NOT NULL CHECK (char_length(description) <= 500),
  reference text NOT NULL CHECK (char_length(reference) <= 100),
  debit bigint NOT NULL CHECK (debit >= 0),
  credit bigint NOT NULL CHECK (credit >= 0),
  PRIMARY KEY (tenant_id, import_id, row),
  FOREIGN KEY (tenant_id, import_id) REFERENCES history_imports,
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts
);

CREATE INDEX history_lines_of_account ON history_lines (tenant_id, account_id, line_date);

CREATE FUNCTION withdraw_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - '{withdrawn_at,withdrawn_by,withdrawn_reason}'::text[]
      IS DISTINCT FROM to_jsonb(OLD) - '{withdrawn_at,withdrawn_by,withdrawn_reason}'::text[]
    OR OLD.withdrawn_at IS NOT NULL
  THEN
    RAISE EXCEPTION 'an import is only withdrawn, once';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER withdraw BEFORE UPDATE ON history_imports FOR EACH ROW EXECUTE FUNCTION withdraw_history();
CREATE TRIGGER keep BEFORE DELETE ON history_imports FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON history_imports EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON history_files FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON history_files EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON history_balances FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON history_balances EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON history_lines FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON history_lines EXECUTE FUNCTION refuse_change();

ALTER TABLE history_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE history_imports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON history_imports
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE history_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE history_files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON history_files
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE history_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE history_balances FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON history_balances
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE history_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE history_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON history_lines
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON history_imports, history_files, history_balances, history_lines TO accounting_server;
GRANT UPDATE (withdrawn_at, withdrawn_by, withdrawn_reason) ON history_imports TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named', 'file_imported', 'upload_removed',
  'line_excluded', 'line_included', 'bank_account_added', 'bank_mapping_changed', 'tax_filed', 'supply_info_recorded', 'payroll_account_set',
  'tax_amendment_requested', 'tax_amendment_accepted', 'tax_amendment_declined', 'journal_booked', 'exported',
  'history_imported', 'history_withdrawn')) NOT VALID;
