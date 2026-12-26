ALTER TABLE money_movements
  ADD COLUMN rate_quoted numeric(20, 10),
  ADD COLUMN rate_quote text,
  ADD COLUMN rate_date date,
  ADD COLUMN rate_source text;
ALTER TABLE money_movements ADD CONSTRAINT money_movements_rate_quoted_check CHECK (rate_quoted > 0) NOT VALID;
ALTER TABLE money_movements ADD CONSTRAINT money_movements_rate_quote_check
  CHECK (rate_quote IN ('foreign_per_home', 'home_per_foreign')) NOT VALID;
ALTER TABLE money_movements ADD CONSTRAINT money_movements_rate_source_check CHECK (char_length(rate_source) BETWEEN 1 AND 200) NOT VALID;
ALTER TABLE money_movements ADD CONSTRAINT money_movements_rate
  CHECK (num_nulls(rate_quoted, rate_quote, rate_date, rate_source) IN (0, 4)) NOT VALID;
