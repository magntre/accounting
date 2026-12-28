ALTER TABLE working_day_answers
  ADD part_day text CHECK (part_day IN ('sick-day', 'paid', 'unpaid')),
  ADD CHECK (part_day IS NULL OR working);
