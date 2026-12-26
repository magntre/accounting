CREATE TABLE bill_drafts (
  tenant_id uuid NOT NULL REFERENCES books,
  id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  supplier text CHECK (char_length(supplier) BETWEEN 1 AND 200),
  number text CHECK (char_length(number) BETWEEN 1 AND 50),
  bill_date date,
  due_date date,
  currency text CHECK (char_length(currency) <= 16 AND currency ~ '^[A-Z][A-Z0-9]*([._-][A-Z0-9]+)*$'),
  reference text CHECK (char_length(reference) BETWEEN 1 AND 100),
  note text CHECK (char_length(note) BETWEEN 1 AND 500),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) <= 100),
  created_at timestamptz NOT NULL,
  discarded_at timestamptz,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX bill_drafts_open ON bill_drafts (tenant_id, created_at, id) WHERE discarded_at IS NULL;

CREATE FUNCTION keep_bill_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.discarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'a discarded draft is not changed';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER keep BEFORE UPDATE ON bill_drafts FOR EACH ROW EXECUTE FUNCTION keep_bill_draft();
CREATE TRIGGER remove BEFORE DELETE ON bill_drafts FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON bill_drafts EXECUTE FUNCTION refuse_change();

ALTER TABLE bill_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bill_drafts
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON bill_drafts TO accounting_server;
GRANT UPDATE (revision, supplier, number, bill_date, due_date, currency, reference, note, lines, discarded_at) ON bill_drafts TO accounting_server;

ALTER TABLE file_links ADD COLUMN draft_id uuid;
ALTER TABLE file_links ADD FOREIGN KEY (tenant_id, draft_id) REFERENCES bill_drafts NOT VALID;
ALTER TABLE file_links DROP CONSTRAINT file_links_check;
ALTER TABLE file_links ADD CONSTRAINT file_links_check CHECK (num_nonnulls(bank_line_id, document_id, journal_id, draft_id) = 1) NOT VALID;
DROP INDEX file_links_live;
CREATE UNIQUE INDEX file_links_live ON file_links (tenant_id, file_id, bank_line_id, document_id, journal_id, draft_id)
  NULLS NOT DISTINCT WHERE removed_at IS NULL;
CREATE INDEX file_links_draft ON file_links (tenant_id, draft_id) WHERE draft_id IS NOT NULL;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named', 'file_imported', 'upload_removed',
  'line_excluded', 'line_included', 'bank_account_added', 'bank_mapping_changed', 'tax_filed', 'supply_info_recorded', 'payroll_account_set',
  'tax_amendment_requested', 'tax_amendment_accepted', 'tax_amendment_declined', 'journal_booked', 'exported',
  'history_imported', 'history_withdrawn',
  'authenticator_code_issued', 'authenticator_enrolled', 'authenticator_replaced', 'authenticator_removed',
  'file_added', 'file_attached', 'file_detached',
  'bill_drafted', 'bill_draft_changed', 'bill_draft_discarded')) NOT VALID;
