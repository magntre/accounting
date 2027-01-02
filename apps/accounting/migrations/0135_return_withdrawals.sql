CREATE TABLE return_withdrawals (
  tenant_id uuid NOT NULL,
  return_id uuid NOT NULL,
  was text NOT NULL CHECK (was IN ('never_sent', 'sent_differently')),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  user_id uuid NOT NULL,
  at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, return_id),
  FOREIGN KEY (tenant_id, return_id) REFERENCES tax_returns (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE TRIGGER keep BEFORE UPDATE ON return_withdrawals FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER remove BEFORE DELETE ON return_withdrawals FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON return_withdrawals EXECUTE FUNCTION refuse_change();
ALTER TABLE return_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_withdrawals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON return_withdrawals
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON return_withdrawals TO accounting_server;

CREATE FUNCTION return_void(r tax_returns) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM return_withdrawals w WHERE w.tenant_id = r.tenant_id AND w.return_id = (
    SELECT b.id FROM tax_returns b
    WHERE b.tenant_id = r.tenant_id AND b.registration_id = r.registration_id AND b.period_end = r.period_end
      AND b.version <= r.version AND b.state <> 'requested'
    ORDER BY b.version DESC LIMIT 1))
$$;

CREATE OR REPLACE FUNCTION keep_tax_return() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.state = 'external' AND NOT return_void(OLD) AND NOT EXISTS (SELECT FROM tax_returns x
      WHERE x.tenant_id = OLD.tenant_id AND x.registration_id = OLD.registration_id
        AND x.period_end >= OLD.period_end AND x.state <> 'external' AND NOT return_void(x))
  THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'a return is never changed, and removed only when it was filed elsewhere and no return here follows it';
END
$$;

CREATE OR REPLACE FUNCTION keep_return_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT FROM tax_returns r
      WHERE r.tenant_id = OLD.tenant_id AND r.id = OLD.return_id AND r.state = 'external' AND NOT return_void(r)
        AND NOT EXISTS (SELECT FROM tax_returns x
          WHERE x.tenant_id = r.tenant_id AND x.registration_id = r.registration_id
            AND x.period_end >= r.period_end AND x.state <> 'external' AND NOT return_void(x)))
    THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'a return item is removed only with a return filed elsewhere';
  END IF;
  IF to_jsonb(NEW) - 'released_at' IS DISTINCT FROM to_jsonb(OLD) - 'released_at'
    OR OLD.released_at IS NOT NULL
    OR NOT EXISTS (
      SELECT FROM return_decisions d
      WHERE d.tenant_id = OLD.tenant_id AND d.return_id = OLD.return_id AND d.outcome = 'declined'
      UNION ALL
      SELECT FROM return_withdrawals w
      WHERE w.tenant_id = OLD.tenant_id AND w.return_id = OLD.return_id)
  THEN
    RAISE EXCEPTION 'a return item is released only when its request is declined or its return is withdrawn';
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
  'account_stopped', 'account_used_again', 'invoice_settings_set', 'account_added', 'account_changed', 'year_end_line_added', 'year_end_line_removed', 'year_end_marked_final', 'year_end_final_taken_back',
  'balance_date_unapproved', 'debt_written_off', 'debt_recovered', 'balance_date_taken_back',
  'bank_reconciled', 'bank_reconciled_taken_back', 'tax_period_taken_back', 'asset_added', 'asset_removed', 'asset_use_set', 'opening_corrected', 'bank_owing_set', 'tax_withdrawn')) NOT VALID;
