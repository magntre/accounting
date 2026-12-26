CREATE TABLE bill_repeats (
  tenant_id uuid NOT NULL REFERENCES books,
  id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  supplier text NOT NULL CHECK (char_length(supplier) BETWEEN 1 AND 200),
  currency text NOT NULL CHECK (char_length(currency) <= 16 AND currency ~ '^[A-Z][A-Z0-9]*([._-][A-Z0-9]+)*$'),
  reference text CHECK (char_length(reference) BETWEEN 1 AND 100),
  note text CHECK (char_length(note) BETWEEN 1 AND 500),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 100),
  day smallint NOT NULL CHECK (day BETWEEN 1 AND 31),
  every_months smallint NOT NULL CHECK (every_months BETWEEN 1 AND 120),
  first_date date NOT NULL,
  last_date date CHECK (last_date >= first_date),
  due_days smallint CHECK (due_days BETWEEN 0 AND 365),
  next_from date NOT NULL,
  created_at timestamptz NOT NULL,
  stopped_at timestamptz,
  PRIMARY KEY (tenant_id, id)
);

CREATE FUNCTION keep_bill_repeat() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.stopped_at IS NOT NULL THEN
    RAISE EXCEPTION 'a stopped repeating bill is not changed';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER keep BEFORE UPDATE ON bill_repeats FOR EACH ROW EXECUTE FUNCTION keep_bill_repeat();
CREATE TRIGGER remove BEFORE DELETE ON bill_repeats FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON bill_repeats EXECUTE FUNCTION refuse_change();

ALTER TABLE bill_repeats ENABLE ROW LEVEL SECURITY;
ALTER TABLE bill_repeats FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bill_repeats
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));
GRANT SELECT, INSERT ON bill_repeats TO accounting_server;
GRANT UPDATE (revision, supplier, currency, reference, note, lines, day, every_months, first_date, last_date, due_days, next_from, stopped_at) ON bill_repeats TO accounting_server;

ALTER TABLE bill_drafts ADD COLUMN repeat_id uuid, ADD COLUMN repeat_month date;
ALTER TABLE bill_drafts ADD FOREIGN KEY (tenant_id, repeat_id) REFERENCES bill_repeats NOT VALID;
ALTER TABLE bill_drafts ADD CONSTRAINT bill_drafts_repeat CHECK ((repeat_id IS NULL) = (repeat_month IS NULL)) NOT VALID;
CREATE UNIQUE INDEX bill_drafts_repeated ON bill_drafts (tenant_id, repeat_id, repeat_month) WHERE repeat_id IS NOT NULL;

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
  'assistant_allowed', 'assistant_cancelled', 'contact_added', 'contact_changed', 'assistant_withdrawn', 'bill_approved', 'assistant_reuse_seen', 'proposal_prepared', 'restored', 'proposal_confirmed', 'proposal_rejected', 'credit_noted', 'document_voided', 'bill_repeat_set', 'bill_repeat_stopped')) NOT VALID;
