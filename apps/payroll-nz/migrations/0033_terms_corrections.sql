ALTER TABLE terms ADD COLUMN revision int NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE terms DROP CONSTRAINT terms_pkey, ADD PRIMARY KEY (tenant_id, employment_id, dated, revision);

ALTER TABLE terms DROP CONSTRAINT terms_day_hour_hundredths_check;
ALTER TABLE terms RENAME COLUMN day_hour_hundredths TO day_seconds;
ALTER TABLE terms
  ALTER COLUMN day_seconds TYPE int USING day_seconds * 36,
  ADD CHECK (day_seconds BETWEEN 1 AND 86400);

CREATE VIEW current_terms WITH (security_invoker = true) AS
  SELECT DISTINCT ON (tenant_id, employment_id, dated) * FROM terms
  ORDER BY tenant_id, employment_id, dated, revision DESC;

GRANT SELECT ON current_terms TO payroll_nz_server;
