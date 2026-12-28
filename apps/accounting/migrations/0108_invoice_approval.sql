ALTER TABLE invoice_drafts
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN sequence integer CHECK (sequence > 0),
  ADD CONSTRAINT invoice_drafts_numbered CHECK ((approved_at IS NULL) = (sequence IS NULL)),
  ADD CONSTRAINT invoice_drafts_one_end CHECK (approved_at IS NULL OR discarded_at IS NULL);
CREATE UNIQUE INDEX invoice_drafts_sequence ON invoice_drafts (tenant_id, sequence);

CREATE OR REPLACE FUNCTION keep_invoice_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.discarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'a discarded draft is not changed';
  END IF;
  IF OLD.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'an approved invoice is not changed';
  END IF;
  RETURN NEW;
END
$$;
GRANT UPDATE (approved_at, sequence) ON invoice_drafts TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named', 'file_imported', 'upload_removed',
  'line_excluded', 'line_included', 'bank_account_added', 'bank_mapping_changed', 'tax_filed', 'supply_info_recorded', 'supply_info_withdrawn', 'payroll_account_set',
  'tax_amendment_requested', 'tax_amendment_accepted', 'tax_amendment_declined', 'journal_booked', 'exported',
  'history_imported', 'history_withdrawn',
  'authenticator_code_issued', 'authenticator_enrolled', 'authenticator_replaced', 'authenticator_removed', 'authenticator_resealed',
  'file_added', 'file_attached', 'file_detached',
  'bill_drafted', 'bill_draft_changed', 'bill_draft_discarded',
  'assistant_allowed', 'assistant_cancelled', 'contact_added', 'contact_changed', 'assistant_withdrawn', 'bill_approved', 'assistant_reuse_seen', 'proposal_prepared', 'restored', 'proposal_confirmed', 'proposal_rejected', 'credit_noted', 'document_voided', 'bill_repeat_set', 'bill_repeat_stopped', 'tax_written_off',
  'books_closed', 'books_reopened', 'tax_declined',
  'tax_registration_taken_back', 'tax_elsewhere_taken_back',
  'bill_numbered', 'invoice_drafted', 'invoice_draft_changed', 'invoice_draft_discarded', 'invoice_approved')) NOT VALID;
