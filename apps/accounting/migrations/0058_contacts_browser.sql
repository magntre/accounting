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
  'assistant_allowed', 'assistant_cancelled', 'contact_added', 'contact_changed')) NOT VALID;

ALTER TABLE documents ADD COLUMN party_key text
  GENERATED ALWAYS AS (lower(btrim(regexp_replace(party, '\s+', ' ', 'g')))) STORED;
CREATE INDEX documents_party ON documents (tenant_id, party_key, document_date DESC, id DESC)
  WHERE removed_at IS NULL;

CREATE OR REPLACE FUNCTION remove_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.source_id IS NULL AND NEW.source_id IS NOT NULL THEN
    IF OLD.kind <> 'invoice' OR OLD.removed_at IS NOT NULL
      OR to_jsonb(NEW) - 'source_id' - 'party_key' IS DISTINCT FROM to_jsonb(OLD) - 'source_id' - 'party_key'
    THEN
      RAISE EXCEPTION 'only a live invoice takes the id of its sender';
    END IF;
  ELSIF to_jsonb(NEW) - 'removed_at' - 'party_key' IS DISTINCT FROM to_jsonb(OLD) - 'removed_at' - 'party_key' OR OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a document is only marked as removed, once';
  END IF;
  IF EXISTS (SELECT FROM allocations a
    JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
    WHERE a.tenant_id = OLD.tenant_id AND a.document_id = OLD.id)
  THEN
    RAISE EXCEPTION 'a paid document is not removed or taken over';
  END IF;
  RETURN NEW;
END
$$;
