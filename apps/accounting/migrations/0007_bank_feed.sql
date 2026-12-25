CREATE TABLE bank_feeds (
  tenant_id uuid NOT NULL,
  bank_account_id uuid NOT NULL,
  subject text CHECK (char_length(subject) BETWEEN 1 AND 128 AND subject !~ '[[:cntrl:]]'),
  pulled_at timestamptz,
  PRIMARY KEY (tenant_id, bank_account_id),
  FOREIGN KEY (tenant_id, bank_account_id) REFERENCES bank_accounts,
  CHECK (subject IS NOT NULL OR pulled_at IS NULL)
);

ALTER TABLE bank_line_ids ADD COLUMN feed text NOT NULL;
ALTER TABLE bank_line_ids DROP CONSTRAINT bank_line_ids_pkey;
ALTER TABLE bank_line_ids ADD PRIMARY KEY (tenant_id, bank_account_id, feed, external_id);

CREATE INDEX bank_line_ids_of_line ON bank_line_ids (tenant_id, bank_account_id, line_id);

CREATE TRIGGER remove BEFORE DELETE ON bank_feeds FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON bank_feeds EXECUTE FUNCTION refuse_change();

ALTER TABLE bank_feeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_feeds FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bank_feeds
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON bank_feeds TO accounting_server;
GRANT UPDATE (subject, pulled_at) ON bank_feeds TO accounting_server;

ALTER TABLE bank_lines ADD COLUMN held boolean NOT NULL DEFAULT false;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound')) NOT VALID;
