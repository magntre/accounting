ALTER TABLE postings DROP CONSTRAINT postings_kind_check;
ALTER TABLE postings ADD CONSTRAINT postings_kind_check CHECK (kind IN ('opening', 'reversal')) NOT VALID;
ALTER TABLE postings ADD COLUMN reverses_posting_id uuid;
ALTER TABLE postings ADD FOREIGN KEY (tenant_id, reverses_posting_id) REFERENCES postings (tenant_id, id) NOT VALID;
ALTER TABLE postings ADD CHECK ((kind = 'reversal') = (reverses_posting_id IS NOT NULL)) NOT VALID;
CREATE INDEX postings_reverses ON postings (tenant_id, reverses_posting_id);

CREATE OR REPLACE FUNCTION settle_posting() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state <> 'pending' OR NEW.state = 'pending'
    OR (NEW.tenant_id, NEW.id, NEW.kind, NEW.external_id, NEW.posting_date, NEW.reverses_posting_id, NEW.created_at)
      IS DISTINCT FROM
      (OLD.tenant_id, OLD.id, OLD.kind, OLD.external_id, OLD.posting_date, OLD.reverses_posting_id, OLD.created_at)
  THEN
    RAISE EXCEPTION 'only the outcome of a pending posting is written';
  END IF;
  RETURN NEW;
END
$$;

GRANT INSERT (reverses_posting_id) ON postings TO accounting_server;
