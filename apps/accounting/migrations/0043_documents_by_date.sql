CREATE INDEX documents_by_date ON documents (tenant_id, kind, document_date, id) WHERE removed_at IS NULL;
