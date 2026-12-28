CREATE OR REPLACE FUNCTION remove_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.settled_on IS DISTINCT FROM OLD.settled_on AND to_jsonb(NEW) - 'settled_on' = to_jsonb(OLD) - 'settled_on' THEN
    IF NEW.settled_on IS DISTINCT FROM settled_day(OLD) THEN
      RAISE EXCEPTION 'the settled day of a document is what its payments add up to';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.number = '' AND NEW.number <> '' THEN
    IF OLD.kind <> 'bill' OR OLD.removed_at IS NOT NULL OR to_jsonb(NEW) - 'number' IS DISTINCT FROM to_jsonb(OLD) - 'number' THEN
      RAISE EXCEPTION 'a live bill takes its number once, and nothing else with it';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.source_id IS NULL AND NEW.source_id IS NOT NULL THEN
    IF OLD.kind <> 'invoice' OR OLD.removed_at IS NOT NULL OR (OLD.contact_id IS NOT NULL AND NEW.contact_id IS NULL)
      OR to_jsonb(NEW) - 'source_id' - 'contact_id' IS DISTINCT FROM to_jsonb(OLD) - 'source_id' - 'contact_id'
    THEN
      RAISE EXCEPTION 'only a live invoice takes the id of its sender';
    END IF;
  ELSIF OLD.contact_id IS NULL AND NEW.contact_id IS NOT NULL THEN
    IF to_jsonb(NEW) - 'contact_id' IS DISTINCT FROM to_jsonb(OLD) - 'contact_id' THEN
      RAISE EXCEPTION 'a document takes its contact once, and nothing else with it';
    END IF;
    RETURN NEW;
  ELSIF to_jsonb(NEW) - 'removed_at' IS DISTINCT FROM to_jsonb(OLD) - 'removed_at'
    OR OLD.removed_at IS NOT NULL AND (OLD.source_id IS NULL OR NEW.removed_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'a document is only marked as removed, once, and only a sent one comes back';
  END IF;
  IF EXISTS (SELECT FROM allocations a
    JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
    WHERE a.tenant_id = OLD.tenant_id AND a.document_id = OLD.id)
  THEN
    RAISE EXCEPTION 'a paid document is not removed or taken over';
  END IF;
  IF OLD.source_id IS NOT NULL AND NEW.removed_at IS NOT NULL
    AND EXISTS (SELECT FROM invoice_payments i WHERE i.tenant_id = OLD.tenant_id AND i.document_id = OLD.id)
  THEN
    RAISE EXCEPTION 'a sent invoice with a payment is not left out';
  END IF;
  RETURN NEW;
END
$$;

GRANT UPDATE (number) ON documents TO accounting_server;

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
  'bill_numbered')) NOT VALID;
