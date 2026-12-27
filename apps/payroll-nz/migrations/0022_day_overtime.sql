ALTER TABLE working_day_answers ADD COLUMN overtime_hundredths smallint CHECK (overtime_hundredths BETWEEN 0 AND 2400);

ALTER TABLE working_day_answers ADD CHECK (overtime_hundredths IS NULL OR (working AND NOT average_pay));
