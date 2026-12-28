CREATE TABLE year_end_versions (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  year_to date NOT NULL,
  kept_at timestamptz NOT NULL,
  user_id uuid NOT NULL,
  note text CHECK (char_length(note) BETWEEN 1 AND 200),
  figures jsonb NOT NULL,
  accounts jsonb NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE INDEX year_end_versions_year ON year_end_versions (tenant_id, year_to);

CREATE TABLE year_end_take_backs (
  tenant_id uuid NOT NULL,
  version_id uuid NOT NULL,
  user_id uuid NOT NULL,
  at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, version_id),
  FOREIGN KEY (tenant_id, version_id) REFERENCES year_end_versions,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE TRIGGER keep BEFORE UPDATE ON year_end_versions FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON year_end_versions FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON year_end_versions EXECUTE FUNCTION refuse_change();
CREATE TRIGGER keep BEFORE UPDATE ON year_end_take_backs FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON year_end_take_backs FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON year_end_take_backs EXECUTE FUNCTION refuse_change();

ALTER TABLE year_end_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE year_end_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON year_end_versions
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON year_end_versions TO accounting_server;

ALTER TABLE year_end_take_backs ENABLE ROW LEVEL SECURITY;
ALTER TABLE year_end_take_backs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON year_end_take_backs
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON year_end_take_backs TO accounting_server;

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
  'account_stopped', 'account_used_again', 'invoice_settings_set', 'account_added', 'account_changed', 'year_end_line_added', 'year_end_line_removed', 'year_end_marked_final', 'year_end_final_taken_back')) NOT VALID;
