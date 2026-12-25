CREATE INDEX postings_pending ON postings (tenant_id, created_at, id) WHERE state = 'pending';
