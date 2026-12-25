ALTER TABLE tax_returns ADD COLUMN version int NOT NULL DEFAULT 1 CHECK (version > 0);
ALTER TABLE tax_returns ADD COLUMN requested_on date;
ALTER TABLE tax_returns DROP CONSTRAINT tax_returns_tenant_id_registration_id_period_end_key;
ALTER TABLE tax_returns ADD CONSTRAINT tax_returns_version_key UNIQUE (tenant_id, registration_id, period_end, version);
ALTER TABLE tax_returns DROP CONSTRAINT tax_returns_state_check;
ALTER TABLE tax_returns ADD CONSTRAINT tax_returns_state_check CHECK (state IN ('filed', 'external', 'requested')) NOT VALID;
ALTER TABLE tax_returns DROP CONSTRAINT tax_returns_figures_check;
ALTER TABLE tax_returns ADD CONSTRAINT tax_returns_figures_check CHECK (
  (state = 'external') = (boxes IS NULL) AND (state = 'filed') = (filed_on IS NOT NULL)
  AND (state = 'requested') = (requested_on IS NOT NULL)) NOT VALID;

CREATE TABLE return_decisions (
  tenant_id uuid NOT NULL,
  return_id uuid NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('accepted', 'declined')),
  decided_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, return_id),
  FOREIGN KEY (tenant_id, return_id) REFERENCES tax_returns
);

ALTER TABLE return_items ADD COLUMN released_at timestamptz;
ALTER TABLE return_items DROP CONSTRAINT return_items_pkey;
ALTER TABLE return_items ADD PRIMARY KEY (tenant_id, return_id, due_id);
CREATE UNIQUE INDEX return_items_counted_once ON return_items (tenant_id, due_id) WHERE released_at IS NULL;

CREATE FUNCTION keep_return_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - 'released_at' IS DISTINCT FROM to_jsonb(OLD) - 'released_at'
    OR OLD.released_at IS NOT NULL
    OR NOT EXISTS (SELECT FROM return_decisions d
      WHERE d.tenant_id = OLD.tenant_id AND d.return_id = OLD.return_id AND d.outcome = 'declined')
  THEN
    RAISE EXCEPTION 'a return item is released only when its request is declined';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE TRIGGER keep BEFORE UPDATE OR DELETE ON return_items FOR EACH ROW EXECUTE FUNCTION keep_return_item();

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON return_decisions FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON return_decisions EXECUTE FUNCTION refuse_change();
ALTER TABLE return_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON return_decisions
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON return_decisions TO accounting_server;
GRANT UPDATE (released_at) ON return_items TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named',
  'file_imported', 'upload_removed', 'line_excluded', 'line_included', 'bank_account_added', 'bank_mapping_changed', 'tax_filed', 'supply_info_recorded', 'payroll_account_set',
  'tax_amendment_requested', 'tax_amendment_accepted', 'tax_amendment_declined')) NOT VALID;
