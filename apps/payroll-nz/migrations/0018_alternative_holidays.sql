ALTER TABLE pay_run_pays ADD COLUMN alternative_dates date[] NOT NULL DEFAULT '{}';
CREATE INDEX working_day_answers_by_day ON working_day_answers (tenant_id, day);
