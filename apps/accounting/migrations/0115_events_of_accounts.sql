CREATE INDEX events_of_accounts ON events (tenant_id, subject) WHERE action IN ('account_added', 'report_line_set');
