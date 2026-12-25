CREATE TABLE authenticators (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  sealed bytea,
  key_id text CHECK (key_id ~ '^[a-z0-9-]{1,32}$'),
  enrolled_at timestamptz,
  last_step bigint,
  wrong integer NOT NULL DEFAULT 0 CHECK (wrong >= 0),
  wait_until timestamptz,
  pending_sealed bytea,
  pending_key_id text CHECK (pending_key_id ~ '^[a-z0-9-]{1,32}$'),
  pending_until timestamptz,
  code_sha256 bytea CHECK (length(code_sha256) = 32),
  code_until timestamptz,
  code_tries integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users,
  CHECK (num_nulls(sealed, key_id, enrolled_at) IN (0, 3)),
  CHECK (num_nulls(pending_sealed, pending_key_id, pending_until) IN (0, 3)),
  CHECK (num_nulls(code_sha256, code_until) IN (0, 2))
);

ALTER TABLE authenticators ENABLE ROW LEVEL SECURITY;
ALTER TABLE authenticators FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON authenticators
  USING (tenant_id = (SELECT current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT current_tenant_id()));

GRANT SELECT, INSERT, DELETE ON authenticators TO accounting_server;
GRANT UPDATE (sealed, key_id, enrolled_at, last_step, wrong, wait_until, pending_sealed, pending_key_id, pending_until,
  code_sha256, code_until, code_tries) ON authenticators TO accounting_server;

ALTER TABLE sessions ADD COLUMN wrong_codes integer NOT NULL DEFAULT 0;
GRANT UPDATE (wrong_codes) ON sessions TO accounting_server;

ALTER TABLE events DROP CONSTRAINT events_action_check;
ALTER TABLE events ADD CONSTRAINT events_action_check CHECK (action IN ('user_added', 'code_issued', 'linked',
  'unlinked', 'disabled', 'signed_in', 'signed_out', 'refused', 'chart_imported', 'opening_submitted', 'tax_set',
  'role_set', 'feed_bound', 'feed_unbound', 'coded', 'undone', 'items_imported', 'item_removed', 'rates_imported',
  'line_same', 'line_different', 'report_line_set', 'gateway_set', 'balance_date_set', 'books_named', 'file_imported', 'upload_removed',
  'line_excluded', 'line_included', 'bank_account_added', 'bank_mapping_changed', 'tax_filed', 'supply_info_recorded', 'payroll_account_set',
  'tax_amendment_requested', 'tax_amendment_accepted', 'tax_amendment_declined', 'journal_booked', 'exported',
  'history_imported', 'history_withdrawn',
  'authenticator_code_issued', 'authenticator_enrolled', 'authenticator_replaced', 'authenticator_removed')) NOT VALID;
