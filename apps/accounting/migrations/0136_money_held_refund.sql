ALTER TABLE money_held_use ADD COLUMN position smallint NOT NULL DEFAULT 1;
ALTER TABLE money_held_use DROP CONSTRAINT money_held_use_pkey;
ALTER TABLE money_held_use ADD PRIMARY KEY (tenant_id, match_id, position);
