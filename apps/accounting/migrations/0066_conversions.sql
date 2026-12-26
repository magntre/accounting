ALTER TABLE bank_matches ADD COLUMN leg smallint NOT NULL DEFAULT 1 CHECK (leg IN (1, 2));
ALTER TABLE bank_matches DROP CONSTRAINT bank_matches_tenant_id_posting_id_key;
ALTER TABLE bank_matches ADD UNIQUE (tenant_id, posting_id, leg);
