ALTER TABLE coding_supply_information ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);
ALTER TABLE coding_supply_information ALTER COLUMN held_on DROP NOT NULL;
ALTER TABLE coding_supply_information DROP CONSTRAINT coding_supply_information_pkey;
ALTER TABLE coding_supply_information ADD PRIMARY KEY (tenant_id, match_id, version);
