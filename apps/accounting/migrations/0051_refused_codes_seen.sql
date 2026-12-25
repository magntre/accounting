ALTER TABLE users ADD COLUMN codes_seen_at timestamptz;
GRANT UPDATE (codes_seen_at) ON users TO accounting_server;
CREATE INDEX events_refused ON events (tenant_id, user_id, at) WHERE action = 'refused';
