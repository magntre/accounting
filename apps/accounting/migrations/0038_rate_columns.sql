ALTER TABLE documents
  ADD COLUMN rate_quoted numeric(20, 10),
  ADD COLUMN rate_quote text,
  ADD COLUMN rate_date date,
  ADD COLUMN rate_source text;
ALTER TABLE documents ADD CONSTRAINT documents_rate_quoted_check CHECK (rate_quoted > 0) NOT VALID;
ALTER TABLE documents ADD CONSTRAINT documents_rate_quote_check
  CHECK (rate_quote IN ('foreign_per_home', 'home_per_foreign')) NOT VALID;
ALTER TABLE documents ADD CONSTRAINT documents_rate_source_check CHECK (char_length(rate_source) BETWEEN 1 AND 200) NOT VALID;
ALTER TABLE documents ADD CONSTRAINT documents_rate
  CHECK (num_nulls(rate_quoted, rate_quote, rate_date, rate_source) IN (0, 4)) NOT VALID;

ALTER TABLE tax_rows
  ADD COLUMN rate_quoted numeric(20, 10),
  ADD COLUMN rate_quote text,
  ADD COLUMN rate_date date,
  ADD COLUMN rate_source text;
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_rate_quoted_check CHECK (rate_quoted > 0) NOT VALID;
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_rate_quote_check
  CHECK (rate_quote IN ('foreign_per_home', 'home_per_foreign')) NOT VALID;
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_rate_source_check CHECK (char_length(rate_source) BETWEEN 1 AND 200) NOT VALID;
ALTER TABLE tax_rows ADD CONSTRAINT tax_rows_rate
  CHECK (num_nulls(rate_quoted, rate_quote, rate_date, rate_source) IN (0, 4)) NOT VALID;

ALTER TABLE document_lines
  ADD COLUMN home_net bigint,
  ADD COLUMN home_tax bigint,
  ADD COLUMN home_gross bigint;
ALTER TABLE document_lines ADD CONSTRAINT document_lines_home
  CHECK (num_nulls(home_net, home_tax, home_gross) IN (0, 3) AND home_gross = home_net + home_tax) NOT VALID;
