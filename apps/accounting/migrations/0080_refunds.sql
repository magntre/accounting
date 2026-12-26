ALTER TABLE allocations DROP CONSTRAINT allocations_amount_check;
ALTER TABLE allocations ADD CONSTRAINT allocations_amount_check CHECK (amount <> 0) NOT VALID;
