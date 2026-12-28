CREATE OR REPLACE FUNCTION settle_posting() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state <> 'pending'
    OR (NEW.state = 'pending' AND (OLD.sent_at IS NOT NULL
      OR to_jsonb(NEW) - '{sent_at,posting_date,true_date}'::text[]
        IS DISTINCT FROM to_jsonb(OLD) - '{sent_at,posting_date,true_date}'::text[]))
    OR (NEW.tenant_id, NEW.id, NEW.kind, NEW.external_id, NEW.created_at, NEW.reverses_posting_id, NEW.after_posting_id)
      IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.kind, OLD.external_id, OLD.created_at, OLD.reverses_posting_id,
        OLD.after_posting_id)
    OR ((NEW.posting_date, NEW.true_date) IS DISTINCT FROM (OLD.posting_date, OLD.true_date)
      AND NOT coalesce(NEW.state = 'pending' AND OLD.kind = 'payment' AND NEW.sent_at IS NULL
        AND NEW.posting_date > OLD.posting_date AND NEW.true_date = coalesce(OLD.true_date, OLD.posting_date), false))
  THEN
    RAISE EXCEPTION 'only the outcome of a pending posting is written';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION redate_waiting_payment(payment uuid, day date) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE postings SET posting_date = day, true_date = coalesce(true_date, posting_date)
  WHERE tenant_id = current_tenant_id() AND id = payment
$$;
REVOKE EXECUTE ON FUNCTION redate_waiting_payment(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION redate_waiting_payment(uuid, date) TO accounting_server;

CREATE FUNCTION sale_key(source text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'acc:inv/' || left(encode(sha256(convert_to(source, 'UTF8')), 'hex'), 32) || '/1'
$$;

ALTER TABLE sent_invoices ADD COLUMN sale_key text GENERATED ALWAYS AS (sale_key(source_id)) STORED;
CREATE INDEX sent_invoices_sale ON sent_invoices (tenant_id, sale_key);
