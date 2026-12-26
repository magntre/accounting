CREATE INDEX postings_booked_later ON postings (tenant_id, posting_date) WHERE true_date IS NOT NULL;
