ALTER TABLE bill_drafts ADD COLUMN approved_at timestamptz;
ALTER TABLE bill_drafts ADD CONSTRAINT bill_drafts_ended CHECK (num_nonnulls(discarded_at, approved_at) <= 1) NOT VALID;
GRANT UPDATE (approved_at) ON bill_drafts TO accounting_server;
DROP INDEX bill_drafts_open;
CREATE INDEX bill_drafts_open ON bill_drafts (tenant_id, created_at, id) WHERE discarded_at IS NULL AND approved_at IS NULL;

CREATE OR REPLACE FUNCTION keep_bill_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.discarded_at IS NOT NULL OR OLD.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'a discarded or approved draft is not changed';
  END IF;
  RETURN NEW;
END
$$;

ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check
  CHECK (kind IN ('opening', 'reversal', 'bank', 'invoice', 'payment', 'return', 'pay_run', 'journal', 'bill')) NOT VALID;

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
  'assistant_allowed', 'assistant_cancelled', 'contact_added', 'contact_changed', 'assistant_withdrawn', 'bill_approved', 'assistant_reuse_seen')) NOT VALID;
