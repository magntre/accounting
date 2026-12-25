CREATE TABLE documents (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('invoice', 'bill')),
  number text NOT NULL CHECK (char_length(number) BETWEEN 1 AND 50),
  party text NOT NULL CHECK (char_length(party) BETWEEN 1 AND 200),
  document_date date NOT NULL,
  due_date date,
  agreed_on date,
  settle_by date,
  continuing boolean,
  currency text NOT NULL CHECK (char_length(currency) <= 16 AND currency ~ '^[A-Z][A-Z0-9]*([._-][A-Z0-9]+)*$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  PRIMARY KEY (tenant_id, id)
);

CREATE UNIQUE INDEX documents_live ON documents (tenant_id, kind, party, number) WHERE removed_at IS NULL;

CREATE TABLE document_lines (
  tenant_id uuid NOT NULL,
  document_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  account_id uuid NOT NULL,
  net bigint NOT NULL,
  tax bigint NOT NULL,
  gross bigint NOT NULL CHECK (gross <> 0),
  PRIMARY KEY (tenant_id, document_id, position),
  FOREIGN KEY (tenant_id, document_id) REFERENCES documents,
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts,
  CHECK (gross = net + tax)
);

ALTER TABLE tax_rows ALTER COLUMN match_id DROP NOT NULL;
ALTER TABLE tax_rows ADD COLUMN document_id uuid;
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_source CHECK (num_nonnulls(match_id, document_id) = 1) NOT VALID;
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_of_document UNIQUE (tenant_id, document_id, position);
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_document_line
  FOREIGN KEY (tenant_id, document_id, position) REFERENCES document_lines NOT VALID;

CREATE FUNCTION remove_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - 'removed_at' IS DISTINCT FROM to_jsonb(OLD) - 'removed_at' OR OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a document is only marked as removed, once';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER remove BEFORE UPDATE ON documents FOR EACH ROW EXECUTE FUNCTION remove_document();
CREATE TRIGGER keep BEFORE DELETE ON documents FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON documents EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON document_lines FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON document_lines EXECUTE FUNCTION refuse_change();

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON documents
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

ALTER TABLE document_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON document_lines
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON documents, document_lines TO accounting_server;
GRANT UPDATE (removed_at) ON documents TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed')) NOT VALID;
