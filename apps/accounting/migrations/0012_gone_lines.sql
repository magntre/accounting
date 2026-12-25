ALTER TABLE bank_lines ADD COLUMN gone_at timestamptz;

CREATE OR REPLACE FUNCTION keep_bank_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - '{excluded_reason,removed_at,gone_at}'::text[]
    IS DISTINCT FROM to_jsonb(OLD) - '{excluded_reason,removed_at,gone_at}'::text[]
    OR OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a bank line is only excluded, included, marked gone or removed';
  END IF;
  RETURN NEW;
END
$$;

GRANT UPDATE (gone_at) ON bank_lines TO accounting_server;
