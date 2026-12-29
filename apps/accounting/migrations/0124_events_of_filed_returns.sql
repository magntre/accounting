CREATE INDEX events_of_filed_returns ON events (tenant_id, subject) WHERE action = 'tax_filed';
