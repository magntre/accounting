CREATE INDEX postings_unsettled ON postings (tenant_id, posting_date) WHERE state <> 'booked';
CREATE INDEX postings_external_id ON postings (tenant_id, external_id);
