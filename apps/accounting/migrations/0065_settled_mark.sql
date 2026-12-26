ALTER TABLE documents ADD COLUMN settled_on date;
CREATE INDEX documents_unsettled ON documents (tenant_id, settled_on) WHERE removed_at IS NULL;
CREATE INDEX invoice_payments_of_posting ON invoice_payments (tenant_id, posting_id);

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

CREATE FUNCTION settled_day(d documents) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN line.total = coalesce(paid.amount, 0) AND paid.unbooked IS NOT TRUE
    THEN greatest(d.document_date, paid.last) END
  FROM (SELECT sum(gross) AS total FROM document_lines
    WHERE tenant_id = d.tenant_id AND document_id = d.id) line,
  (SELECT sum(amount) FILTER (WHERE undone IS NULL) AS amount,
      bool_or(NOT booked) FILTER (WHERE undone IS NULL) AS unbooked, max(greatest(day, undone)) AS last
    FROM (SELECT own.*, (SELECT min(r.posting_date) FROM postings r WHERE r.tenant_id = d.tenant_id
        AND r.reverses_posting_id = own.posting AND r.state = 'booked') AS undone
      FROM (
        SELECT a.amount, p.id AS posting, p.posting_date AS day, p.state <> 'conflicted' AS booked FROM allocations a
          JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
          JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
          WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id AND p.state <> 'refused'
        UNION ALL
        SELECT i.amount, p.id, i.paid_on, p.state NOT IN ('refused', 'conflicted') FROM invoice_payments i
          JOIN postings p ON p.tenant_id = i.tenant_id AND p.id = i.posting_id
          WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id
      ) own) each) paid
$$;

CREATE FUNCTION mark_settled(tenant uuid, ids uuid[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM FROM documents WHERE tenant_id = tenant AND id = ANY(ids) ORDER BY id FOR NO KEY UPDATE;
  UPDATE documents d SET settled_on = settled_day(d)
    WHERE d.tenant_id = tenant AND d.id = ANY(ids) AND d.settled_on IS DISTINCT FROM settled_day(d);
END
$$;

CREATE FUNCTION mark_added() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM mark_settled(tenant_id, array_agg(document_id)) FROM added GROUP BY tenant_id;
  RETURN NULL;
END
$$;

CREATE FUNCTION mark_posted() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed uuid[] := ARRAY[NEW.id, NEW.reverses_posting_id];
BEGIN
  PERFORM mark_settled(NEW.tenant_id, ARRAY(
    SELECT a.document_id FROM bank_matches m
      JOIN allocations a ON a.tenant_id = m.tenant_id AND a.match_id = m.id
      WHERE m.tenant_id = NEW.tenant_id AND m.posting_id = ANY(changed)
    UNION SELECT document_id FROM invoice_payments WHERE tenant_id = NEW.tenant_id AND posting_id = ANY(changed)));
  RETURN NULL;
END
$$;

CREATE TRIGGER mark AFTER INSERT ON document_lines REFERENCING NEW TABLE AS added
  FOR EACH STATEMENT EXECUTE FUNCTION mark_added();
CREATE TRIGGER mark AFTER INSERT ON allocations REFERENCING NEW TABLE AS added
  FOR EACH STATEMENT EXECUTE FUNCTION mark_added();
CREATE TRIGGER mark AFTER INSERT ON invoice_payments REFERENCING NEW TABLE AS added
  FOR EACH STATEMENT EXECUTE FUNCTION mark_added();
CREATE TRIGGER mark AFTER UPDATE ON postings FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION mark_posted();

GRANT UPDATE (settled_on) ON documents TO accounting_server;

ALTER TABLE documents NO FORCE ROW LEVEL SECURITY;
ALTER TABLE document_lines NO FORCE ROW LEVEL SECURITY;
ALTER TABLE allocations NO FORCE ROW LEVEL SECURITY;
ALTER TABLE invoice_payments NO FORCE ROW LEVEL SECURITY;
ALTER TABLE bank_matches NO FORCE ROW LEVEL SECURITY;
ALTER TABLE postings NO FORCE ROW LEVEL SECURITY;
ALTER TABLE documents DISABLE TRIGGER remove;
UPDATE documents d SET settled_on = settled_day(d);
ALTER TABLE documents ENABLE TRIGGER remove;
ALTER TABLE documents FORCE ROW LEVEL SECURITY;
ALTER TABLE document_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE allocations FORCE ROW LEVEL SECURITY;
ALTER TABLE invoice_payments FORCE ROW LEVEL SECURITY;
ALTER TABLE bank_matches FORCE ROW LEVEL SECURITY;
ALTER TABLE postings FORCE ROW LEVEL SECURITY;
