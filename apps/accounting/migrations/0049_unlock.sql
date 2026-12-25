ALTER TABLE sessions
  ADD COLUMN unlocked_until timestamptz,
  ADD COLUMN enrol_until timestamptz;

GRANT UPDATE (unlocked_until, enrol_until) ON sessions TO accounting_server;
