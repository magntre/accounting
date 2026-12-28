ALTER TABLE held_resolutions DROP CONSTRAINT held_resolutions_resolution_check;
ALTER TABLE held_resolutions ADD CONSTRAINT held_resolutions_resolution_check
  CHECK (resolution IN ('released', 'dismissed', 'left_out')) NOT VALID;

ALTER TABLE documents DROP CONSTRAINT documents_sent_stay;

DROP INDEX documents_sent_number;
CREATE UNIQUE INDEX documents_sent_number ON documents (tenant_id, number) WHERE source_id IS NOT NULL AND removed_at IS NULL;

DROP INDEX documents_by_date;
CREATE INDEX documents_by_date ON documents (tenant_id, kind, document_date, id) WHERE removed_at IS NULL OR source_id IS NOT NULL;

CREATE OR REPLACE FUNCTION remove_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.settled_on IS DISTINCT FROM OLD.settled_on AND to_jsonb(NEW) - 'settled_on' = to_jsonb(OLD) - 'settled_on' THEN
    IF NEW.settled_on IS DISTINCT FROM settled_day(OLD) THEN
      RAISE EXCEPTION 'the settled day of a document is what its payments add up to';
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
