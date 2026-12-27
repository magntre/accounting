CREATE INDEX bank_matches_newest ON bank_matches (tenant_id, created_at DESC, id DESC) WHERE released_at IS NULL AND line_id IS NOT NULL;
