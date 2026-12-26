ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named', 'file_imported', 'upload_removed',
  'line_excluded', 'line_included', 'bank_account_added', 'bank_mapping_changed', 'tax_filed', 'supply_info_recorded', 'payroll_account_set',
  'tax_amendment_requested', 'tax_amendment_accepted', 'tax_amendment_declined', 'journal_booked', 'exported',
  'history_imported', 'history_withdrawn',
  'authenticator_code_issued', 'authenticator_enrolled', 'authenticator_replaced', 'authenticator_removed', 'authenticator_resealed',
  'file_added', 'file_attached', 'file_detached',
  'bill_drafted', 'bill_draft_changed', 'bill_draft_discarded',
  'assistant_allowed', 'assistant_cancelled', 'contact_added', 'contact_changed', 'assistant_withdrawn', 'bill_approved', 'assistant_reuse_seen', 'proposal_prepared', 'restored', 'proposal_confirmed', 'proposal_rejected')) NOT VALID;

ALTER TABLE assistant_proposals ADD COLUMN confirmed_at timestamptz;
ALTER TABLE assistant_proposals ADD COLUMN posting_id uuid;
ALTER TABLE assistant_proposals ADD CONSTRAINT assistant_proposals_confirmed_check
  CHECK ((confirmed_at IS NULL) = (posting_id IS NULL));
ALTER TABLE assistant_proposals ADD CONSTRAINT assistant_proposals_posting_fkey
  FOREIGN KEY (tenant_id, posting_id) REFERENCES postings NOT VALID;
ALTER TABLE assistant_proposals DROP CONSTRAINT assistant_proposals_tenant_id_line_id_key;
CREATE UNIQUE INDEX assistant_proposals_open ON assistant_proposals (tenant_id, line_id) WHERE posting_id IS NULL;
CREATE INDEX assistant_proposals_expiry ON assistant_proposals (tenant_id, expires_at) WHERE posting_id IS NULL;

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON assistant_proposals FOR EACH ROW WHEN (OLD.posting_id IS NOT NULL) EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON assistant_proposals EXECUTE FUNCTION refuse_change();
GRANT UPDATE (confirmed_at, posting_id) ON assistant_proposals TO accounting_server;
