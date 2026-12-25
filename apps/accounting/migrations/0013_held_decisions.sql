ALTER TABLE bank_lines ADD COLUMN same_as uuid;
ALTER TABLE bank_lines ADD FOREIGN KEY (tenant_id, same_as, bank_account_id)
  REFERENCES bank_lines (tenant_id, id, bank_account_id) NOT VALID;
ALTER TABLE bank_lines ADD CHECK (same_as IS NULL OR removed_at IS NOT NULL) NOT VALID;

CREATE OR REPLACE FUNCTION keep_bank_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - '{excluded_reason,removed_at,gone_at,held,same_as}'::text[]
    IS DISTINCT FROM to_jsonb(OLD) - '{excluded_reason,removed_at,gone_at,held,same_as}'::text[]
    OR OLD.removed_at IS NOT NULL OR (NEW.held AND NOT OLD.held) THEN
    RAISE EXCEPTION 'a bank line is only excluded, included, marked gone, decided or removed';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION keep_bank_line_id() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - 'line_id' IS DISTINCT FROM to_jsonb(OLD) - 'line_id'
    OR NOT EXISTS (SELECT FROM bank_lines
      WHERE tenant_id = OLD.tenant_id AND id = OLD.line_id AND held AND removed_at IS NULL) THEN
    RAISE EXCEPTION 'a bank line id only moves away from a held line';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE TRIGGER keep BEFORE UPDATE ON bank_line_ids FOR EACH ROW EXECUTE FUNCTION keep_bank_line_id();
CREATE TRIGGER remove BEFORE DELETE ON bank_line_ids FOR EACH ROW EXECUTE FUNCTION refuse_change();

GRANT UPDATE (held, same_as) ON bank_lines TO accounting_server;
GRANT UPDATE (line_id) ON bank_line_ids TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different')) NOT VALID;
