ALTER TABLE hours DROP CONSTRAINT hours_check, DROP CONSTRAINT hours_ordinary_hundredths_check, DROP CONSTRAINT hours_overtime_hundredths_check;
ALTER TABLE hours RENAME COLUMN ordinary_hundredths TO ordinary_seconds;
ALTER TABLE hours RENAME COLUMN overtime_hundredths TO overtime_seconds;
ALTER TABLE hours
  ALTER COLUMN ordinary_seconds TYPE int USING ordinary_seconds * 36,
  ALTER COLUMN overtime_seconds TYPE int USING overtime_seconds * 36,
  ADD CHECK (ordinary_seconds >= 0 AND overtime_seconds >= 0 AND ordinary_seconds + overtime_seconds <= 86400);

ALTER TABLE leave DROP CONSTRAINT leave_hours_hundredths_check;
ALTER TABLE leave RENAME COLUMN hours_hundredths TO taken_seconds;
ALTER TABLE leave
  ALTER COLUMN taken_seconds TYPE int USING taken_seconds * 36,
  ADD CHECK (taken_seconds BETWEEN 0 AND 86400);

ALTER TABLE opening_days DROP CONSTRAINT opening_days_hours_hundredths_check;
ALTER TABLE opening_days RENAME COLUMN hours_hundredths TO worked_seconds;
ALTER TABLE opening_days
  ALTER COLUMN worked_seconds TYPE int USING worked_seconds * 36,
  ADD CHECK (worked_seconds BETWEEN 1 AND 86400);

ALTER TABLE working_day_answers DROP CONSTRAINT working_day_answers_pay_hundredths_check, DROP CONSTRAINT working_day_answers_overtime_hundredths_check;
ALTER TABLE working_day_answers RENAME COLUMN pay_hundredths TO pay_seconds;
ALTER TABLE working_day_answers RENAME COLUMN overtime_hundredths TO overtime_seconds;
ALTER TABLE working_day_answers
  ALTER COLUMN pay_seconds TYPE int USING pay_seconds * 36,
  ALTER COLUMN overtime_seconds TYPE int USING overtime_seconds * 36,
  ADD CHECK (pay_seconds BETWEEN 1 AND 86400),
  ADD CHECK (overtime_seconds BETWEEN 0 AND 86400);
