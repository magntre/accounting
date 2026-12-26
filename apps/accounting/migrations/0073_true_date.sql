ALTER TABLE postings ADD COLUMN true_date date;
ALTER TABLE postings ADD CONSTRAINT postings_true_date CHECK (true_date < posting_date) NOT VALID;
GRANT INSERT (true_date) ON postings TO accounting_server;

CREATE OR REPLACE FUNCTION settle_posting() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state <> 'pending'
    OR (NEW.state = 'pending' AND (OLD.sent_at IS NOT NULL
      OR to_jsonb(NEW) - 'sent_at' IS DISTINCT FROM to_jsonb(OLD) - 'sent_at'))
    OR (NEW.tenant_id, NEW.id, NEW.kind, NEW.external_id, NEW.posting_date, NEW.created_at, NEW.reverses_posting_id,
        NEW.after_posting_id, NEW.true_date)
      IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.kind, OLD.external_id, OLD.posting_date, OLD.created_at,
        OLD.reverses_posting_id, OLD.after_posting_id, OLD.true_date)
  THEN
    RAISE EXCEPTION 'only the outcome of a pending posting is written';
  END IF;
  RETURN NEW;
END
$$;
