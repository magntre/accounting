ALTER TABLE pay_runs
  ADD COLUMN period_from date,
  ADD COLUMN period_to date,
  ADD CONSTRAINT pay_runs_period CHECK ((period_from IS NULL) = (period_to IS NULL) AND period_from <= period_to) NOT VALID;
CREATE INDEX pay_runs_pay_date ON pay_runs (tenant_id, pay_date);
