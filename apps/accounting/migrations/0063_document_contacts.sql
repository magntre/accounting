ALTER TABLE documents ADD COLUMN contact_id uuid;
ALTER TABLE documents ADD FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts NOT VALID;
ALTER TABLE bill_drafts ADD COLUMN contact_id uuid;
ALTER TABLE bill_drafts ADD FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts NOT VALID;
ALTER TABLE documents DROP COLUMN party_key;
CREATE INDEX contacts_name ON contacts (tenant_id, lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))));

CREATE INDEX documents_contact ON documents (tenant_id, contact_id, document_date DESC, id DESC)
  WHERE removed_at IS NULL;
GRANT UPDATE (contact_id) ON documents TO accounting_server;
GRANT UPDATE (contact_id) ON bill_drafts TO accounting_server;

CREATE OR REPLACE FUNCTION remove_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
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
  ELSIF to_jsonb(NEW) - 'removed_at' IS DISTINCT FROM to_jsonb(OLD) - 'removed_at' OR OLD.removed_at IS NOT NULL THEN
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
