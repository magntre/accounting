CREATE OR REPLACE FUNCTION remove_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.source_id IS NULL AND NEW.source_id IS NOT NULL THEN
    IF OLD.kind <> 'invoice' OR OLD.removed_at IS NOT NULL
      OR to_jsonb(NEW) - 'source_id' IS DISTINCT FROM to_jsonb(OLD) - 'source_id'
    THEN
      RAISE EXCEPTION 'only a live invoice takes the id of its sender';
    END IF;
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

GRANT UPDATE (source_id) ON documents TO accounting_server;

ALTER TABLE sent_invoices ADD COLUMN unbooked_number text CHECK (char_length(unbooked_number) BETWEEN 1 AND 128);
CREATE UNIQUE INDEX sent_unbooked_number ON sent_invoices (tenant_id, unbooked_number) WHERE unbooked_number IS NOT NULL;
GRANT UPDATE (unbooked_number) ON sent_invoices TO accounting_server;
