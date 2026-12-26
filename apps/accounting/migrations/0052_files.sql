CREATE TABLE files (
  tenant_id uuid NOT NULL REFERENCES books,
  id uuid NOT NULL,
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  media_type text NOT NULL CHECK (media_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  size integer NOT NULL CHECK (size BETWEEN 1 AND 20971520),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200 AND name !~ '[[:cntrl:]/\\]'),
  content bytea NOT NULL CHECK (octet_length(content) = size),
  added_at timestamptz NOT NULL,
  CHECK (sha256 = sha256(content)),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, sha256)
);
ALTER TABLE files ALTER COLUMN content SET STORAGE EXTERNAL;
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON files FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON files EXECUTE FUNCTION refuse_change();

CREATE TABLE file_links (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  file_id uuid NOT NULL,
  bank_line_id uuid,
  document_id uuid,
  journal_id uuid,
  linked_at timestamptz NOT NULL,
  removed_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES files,
  FOREIGN KEY (tenant_id, bank_line_id) REFERENCES bank_lines,
  FOREIGN KEY (tenant_id, document_id) REFERENCES documents,
  FOREIGN KEY (tenant_id, journal_id) REFERENCES journals,
  CHECK (num_nonnulls(bank_line_id, document_id, journal_id) = 1)
);
CREATE UNIQUE INDEX file_links_live ON file_links (tenant_id, file_id, bank_line_id, document_id, journal_id)
  NULLS NOT DISTINCT WHERE removed_at IS NULL;
CREATE INDEX file_links_bank_line ON file_links (tenant_id, bank_line_id) WHERE bank_line_id IS NOT NULL;
CREATE INDEX file_links_document ON file_links (tenant_id, document_id) WHERE document_id IS NOT NULL;
CREATE INDEX file_links_journal ON file_links (tenant_id, journal_id) WHERE journal_id IS NOT NULL;

CREATE FUNCTION keep_file_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.removed_at IS NOT NULL OR to_jsonb(NEW) - 'removed_at' IS DISTINCT FROM to_jsonb(OLD) - 'removed_at' THEN
    RAISE EXCEPTION 'a link is only removed, once';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER keep BEFORE UPDATE ON file_links FOR EACH ROW EXECUTE FUNCTION keep_file_link();
CREATE TRIGGER remove BEFORE DELETE ON file_links FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON file_links EXECUTE FUNCTION refuse_change();

ALTER TABLE files ENABLE ROW LEVEL SECURITY;
ALTER TABLE files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON files
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON files TO accounting_server;

ALTER TABLE file_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON file_links
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON file_links TO accounting_server;
GRANT UPDATE (removed_at) ON file_links TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named', 'file_imported', 'upload_removed',
  'line_excluded', 'line_included', 'bank_account_added', 'bank_mapping_changed', 'tax_filed', 'supply_info_recorded', 'payroll_account_set',
  'tax_amendment_requested', 'tax_amendment_accepted', 'tax_amendment_declined', 'journal_booked', 'exported',
  'history_imported', 'history_withdrawn',
  'authenticator_code_issued', 'authenticator_enrolled', 'authenticator_replaced', 'authenticator_removed',
  'file_added', 'file_attached', 'file_detached')) NOT VALID;
