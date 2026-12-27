ALTER TABLE terms ADD COLUMN overtime_rate_cents bigint;

ALTER TABLE terms ADD CONSTRAINT terms_overtime_rate_check CHECK (overtime_rate_cents IS NULL OR (overtime_rate_cents > 0 AND rate_per = 'hour'));
