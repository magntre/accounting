GRANT UPDATE (type) ON accounts TO accounting_server;
CREATE OR REPLACE FUNCTION keep_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.code, NEW.created_at)
      IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.code, OLD.created_at)
    OR (NEW.role IS DISTINCT FROM OLD.role AND 'opening_balances' IN (OLD.role, NEW.role))
    OR (OLD.role IS NOT NULL AND NEW.role IS DISTINCT FROM OLD.role AND EXISTS (SELECT FROM posting_lines l
      WHERE l.tenant_id = OLD.tenant_id AND l.account_id = OLD.id))
    OR (NEW.type IS DISTINCT FROM OLD.type AND (OLD.role IS NOT NULL OR OLD.ledger_account_id IS NOT NULL
      OR EXISTS (SELECT FROM posting_lines l WHERE l.tenant_id = OLD.tenant_id AND l.account_id = OLD.id)
      OR EXISTS (SELECT FROM history_balances h WHERE h.tenant_id = OLD.tenant_id AND h.account_id = OLD.id)
      OR EXISTS (SELECT FROM history_lines h WHERE h.tenant_id = OLD.tenant_id AND h.account_id = OLD.id)))
    OR (OLD.ledger_account_id IS NOT NULL AND NEW.ledger_account_id IS DISTINCT FROM OLD.ledger_account_id)
  THEN
    RAISE EXCEPTION 'this part of an account never changes';
  END IF;
  RETURN NEW;
END
$$;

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
  'bill_numbered', 'invoice_drafted', 'invoice_draft_changed', 'invoice_draft_discarded', 'invoice_approved',
  'account_stopped', 'account_used_again', 'invoice_settings_set', 'account_added', 'account_changed')) NOT VALID;
