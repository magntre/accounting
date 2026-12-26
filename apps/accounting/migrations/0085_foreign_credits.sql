ALTER TABLE credit_lines ADD COLUMN home_net bigint, ADD COLUMN home_tax bigint, ADD COLUMN home_gross bigint,
  ADD CONSTRAINT credit_lines_home CHECK ((home_net IS NULL) = (home_gross IS NULL)
    AND (home_tax IS NULL) = (home_gross IS NULL) AND home_gross = home_net + home_tax) NOT VALID;

ALTER TABLE invoice_payments ADD COLUMN home_released bigint;
