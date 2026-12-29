CREATE TABLE fixed_assets (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  account_id uuid NOT NULL,
  accumulated_id uuid,
  building boolean NOT NULL,
  bought date NOT NULL,
  available date NOT NULL,
  cost bigint NOT NULL CHECK (cost > 0),
  currency text NOT NULL,
  method text NOT NULL CHECK (method IN ('diminishing_value', 'straight_line')),
  rate integer NOT NULL CHECK (rate BETWEEN 0 AND 10000),
  claim_boost boolean NOT NULL,
  carried_at date,
  tax_value bigint,
  boost_to_date bigint,
  added_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts,
  FOREIGN KEY (tenant_id, accumulated_id) REFERENCES accounts,
  CHECK ((carried_at IS NULL) = (tax_value IS NULL) AND (carried_at IS NULL) = (boost_to_date IS NULL)),
  CHECK (carried_at IS NULL OR NOT claim_boost)
);

CREATE TABLE fixed_asset_removals (
  tenant_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, asset_id),
  FOREIGN KEY (tenant_id, asset_id) REFERENCES fixed_assets
);

CREATE TRIGGER keep BEFORE UPDATE ON fixed_assets FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON fixed_assets FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON fixed_assets EXECUTE FUNCTION refuse_change();
ALTER TABLE fixed_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON fixed_assets
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON fixed_assets TO accounting_server;

CREATE TRIGGER keep BEFORE UPDATE ON fixed_asset_removals FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON fixed_asset_removals FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON fixed_asset_removals EXECUTE FUNCTION refuse_change();
ALTER TABLE fixed_asset_removals ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_asset_removals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON fixed_asset_removals
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON fixed_asset_removals TO accounting_server;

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
  'account_stopped', 'account_used_again', 'invoice_settings_set', 'account_added', 'account_changed', 'year_end_line_added', 'year_end_line_removed', 'year_end_marked_final', 'year_end_final_taken_back',
  'balance_date_unapproved', 'debt_written_off', 'balance_date_taken_back', 'bank_reconciled', 'bank_reconciled_taken_back', 'tax_period_taken_back', 'asset_added', 'asset_removed')) NOT VALID;
