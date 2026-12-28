CREATE FUNCTION keep_tax_setup() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  registration uuid := coalesce(to_jsonb(OLD) ->> 'registration_id', to_jsonb(OLD) ->> 'id');
BEGIN
  IF TG_OP = 'DELETE'
    AND NOT EXISTS (SELECT FROM tax_rows WHERE tenant_id = OLD.tenant_id AND registration_id = registration)
    AND NOT EXISTS (SELECT FROM tax_returns WHERE tenant_id = OLD.tenant_id AND registration_id = registration)
  THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'what sets up tax is never changed, and removed only while no tax is booked and no return is recorded';
END
$$;

CREATE FUNCTION keep_tax_return() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.state = 'external' AND NOT EXISTS (SELECT FROM tax_returns x
      WHERE x.tenant_id = OLD.tenant_id AND x.registration_id = OLD.registration_id
        AND x.period_end >= OLD.period_end AND x.state <> 'external')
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
      WHERE r.tenant_id = OLD.tenant_id AND r.id = OLD.return_id AND r.state = 'external' AND NOT EXISTS (SELECT FROM tax_returns x
        WHERE x.tenant_id = r.tenant_id AND x.registration_id = r.registration_id
          AND x.period_end >= r.period_end AND x.state <> 'external'))
    THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'a return item is removed only with a return filed elsewhere';
  END IF;
  IF to_jsonb(NEW) - 'released_at' IS DISTINCT FROM to_jsonb(OLD) - 'released_at'
    OR OLD.released_at IS NOT NULL
    OR NOT EXISTS (SELECT FROM return_decisions d
      WHERE d.tenant_id = OLD.tenant_id AND d.return_id = OLD.return_id AND d.outcome = 'declined')
  THEN
    RAISE EXCEPTION 'a return item is released only when its request is declined';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE TRIGGER keep BEFORE UPDATE OR DELETE ON tax_registrations FOR EACH ROW EXECUTE FUNCTION keep_tax_setup();
CREATE OR REPLACE TRIGGER keep BEFORE UPDATE OR DELETE ON tax_settings FOR EACH ROW EXECUTE FUNCTION keep_tax_setup();
CREATE OR REPLACE TRIGGER keep BEFORE UPDATE OR DELETE ON return_previews FOR EACH ROW EXECUTE FUNCTION keep_tax_setup();
CREATE OR REPLACE TRIGGER keep BEFORE UPDATE OR DELETE ON tax_returns FOR EACH ROW EXECUTE FUNCTION keep_tax_return();

GRANT DELETE ON tax_registrations, tax_settings, return_previews, tax_returns, return_items
  TO accounting_server;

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
  'tax_registration_taken_back', 'tax_elsewhere_taken_back')) NOT VALID;

ALTER TABLE events DROP CONSTRAINT events_reason_check;
ALTER TABLE events ADD CONSTRAINT events_reason_check CHECK (reason ~ '^[a-z_]{1,40}$'
  OR action IN ('tax_registration_taken_back', 'tax_elsewhere_taken_back') AND reason ~ '^[a-z0-9_]{1,40}$') NOT VALID;
