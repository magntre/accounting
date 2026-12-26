ALTER TABLE working_day_answers ADD COLUMN pay_hundredths smallint CHECK (pay_hundredths BETWEEN 1 AND 2400);
ALTER TABLE working_day_answers ADD COLUMN average_pay boolean NOT NULL DEFAULT false;
ALTER TABLE working_day_answers ADD CHECK (working OR (NOT average_pay AND pay_hundredths IS NULL));
