ALTER TABLE allocations ADD COLUMN home_released bigint;
ALTER TABLE allocations ADD CONSTRAINT allocations_home_released CHECK (home_released >= 0) NOT VALID;
