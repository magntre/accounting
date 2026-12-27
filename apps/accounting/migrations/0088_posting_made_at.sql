ALTER TABLE postings ADD COLUMN made_at timestamptz;
ALTER TABLE postings ALTER COLUMN made_at SET DEFAULT clock_timestamp();
