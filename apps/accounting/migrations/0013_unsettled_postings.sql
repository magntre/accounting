CREATE INDEX postings_unsettled ON postings (tenant_id, posting_date) WHERE state <> 'booked';
