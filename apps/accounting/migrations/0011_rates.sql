CREATE TABLE rates (
  tenant_id uuid NOT NULL REFERENCES books,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  rate_date date NOT NULL,
  number integer NOT NULL CHECK (number > 0),
  quoted numeric(20, 10) NOT NULL CHECK (quoted > 0),
  quote text NOT NULL CHECK (quote IN ('foreign_per_home', 'home_per_foreign')),
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid,
  operator text CHECK (char_length(operator) BETWEEN 1 AND 100),
  PRIMARY KEY (tenant_id, currency, rate_date, number),
  CHECK (num_nonnulls(user_id, operator) = 1),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users
);

CREATE TRIGGER keep BEFORE UPDATE OR DELETE ON rates FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER empty BEFORE TRUNCATE ON rates EXECUTE FUNCTION refuse_change();

ALTER TABLE rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE rates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON rates
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT ON rates TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported')) NOT VALID;
