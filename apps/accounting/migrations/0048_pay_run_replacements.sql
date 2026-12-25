ALTER TABLE pay_runs ADD COLUMN replaces text;
ALTER TABLE pay_runs ADD FOREIGN KEY (tenant_id, replaces) REFERENCES pay_runs (tenant_id, id) NOT VALID;
CREATE INDEX pay_runs_replaces ON pay_runs (tenant_id, replaces) WHERE replaces IS NOT NULL;

ALTER TABLE postings ADD COLUMN after_posting_id uuid;
ALTER TABLE postings ADD COLUMN sent_at timestamptz;
ALTER TABLE postings ADD FOREIGN KEY (tenant_id, after_posting_id) REFERENCES postings (tenant_id, id) NOT VALID;

CREATE OR REPLACE FUNCTION settle_posting() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state <> 'pending'
    OR (NEW.state = 'pending' AND (OLD.sent_at IS NOT NULL
      OR to_jsonb(NEW) - 'sent_at' IS DISTINCT FROM to_jsonb(OLD) - 'sent_at'))
    OR (NEW.tenant_id, NEW.id, NEW.kind, NEW.external_id, NEW.posting_date, NEW.created_at, NEW.reverses_posting_id,
        NEW.after_posting_id)
      IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.kind, OLD.external_id, OLD.posting_date, OLD.created_at,
        OLD.reverses_posting_id, OLD.after_posting_id)
  THEN
    RAISE EXCEPTION 'only the outcome of a pending posting is written';
  END IF;
  RETURN NEW;
END
$$;

GRANT INSERT (after_posting_id), UPDATE (sent_at) ON postings TO accounting_server;
