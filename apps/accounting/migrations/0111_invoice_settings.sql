CREATE TABLE invoice_settings (
  tenant_id uuid PRIMARY KEY REFERENCES books,
  address_lines text[] NOT NULL CHECK (cardinality(address_lines) <= 6),
  email text NOT NULL CHECK (char_length(email) <= 254),
  phone text NOT NULL CHECK (char_length(phone) <= 50),
  website text NOT NULL CHECK (char_length(website) <= 200),
  prefix text NOT NULL CHECK (prefix ~ '^[A-Za-z0-9./-]{0,20}$'),
  due_days integer NOT NULL CHECK (due_days BETWEEN 0 AND 365)
);
CREATE TRIGGER remove BEFORE DELETE ON invoice_settings FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON invoice_settings EXECUTE FUNCTION refuse_change();

ALTER TABLE invoice_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON invoice_settings
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON invoice_settings TO accounting_server;
GRANT UPDATE (address_lines, email, phone, website, prefix, due_days) ON invoice_settings TO accounting_server;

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
  'account_stopped', 'account_used_again', 'invoice_settings_set')) NOT VALID;
