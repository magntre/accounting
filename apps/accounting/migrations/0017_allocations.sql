CREATE TABLE allocations (
  tenant_id uuid NOT NULL,
  match_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  document_id uuid NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  PRIMARY KEY (tenant_id, match_id, position),
  UNIQUE (tenant_id, match_id, document_id),
  FOREIGN KEY (tenant_id, match_id) REFERENCES bank_matches,
  FOREIGN KEY (tenant_id, document_id) REFERENCES documents
);

CREATE INDEX allocations_of_document ON allocations (tenant_id, document_id);
CREATE INDEX tax_dues_of_row ON tax_dues (tenant_id, tax_row_id);

CREATE OR REPLACE FUNCTION remove_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - 'removed_at' IS DISTINCT FROM to_jsonb(OLD) - 'removed_at' OR OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a document is only marked as removed, once';
  END IF;
  IF EXISTS (SELECT FROM allocations a
    JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
    WHERE a.tenant_id = OLD.tenant_id AND a.document_id = OLD.id)
  THEN
    RAISE EXCEPTION 'a paid document is not removed';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON allocations FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON allocations EXECUTE FUNCTION refuse_change();

ALTER TABLE allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON allocations
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON allocations TO accounting_server;
